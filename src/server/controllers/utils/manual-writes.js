/**
 * Tracks manual writes: the lines written outside the program stream, until the controller
 * answers each of them (`ok` or `error`). They come from clients (Console, widgets, pendants,
 * scripts), macros, the feeder (including the controller's tool-change sequences) and the
 * controller's own line commands such as `$$` or `$H`.
 *
 * Not tracked: lines of the running program (the Sender accounts for them), realtime commands
 * (they get no reply) and the controller's own status and parser state polling.
 *
 * A write is counted by the lines it completes, not by write calls: a raw write can hold
 * several lines, and a fragment without a line ending waits for the rest of its line.
 */
class ManualWriteTracker {
    state = {
      unansweredLines: 0,
      partialLine: '',
    };

    lineTerminator = null;

    producesReply = null;

    /**
     * @brief Creates a tracker for one controller.
     * @param lineTerminator - a regular expression matching what ends a line,
     *   e.g. /\r|\n/ for Grbl, which answers every CR and every LF (an empty line included)
     * @param producesReply - optional; tells whether the controller answers a completed line
     *   (e.g. false for an empty line on Marlin). By default every completed line is answered.
     */
    constructor({ lineTerminator, producesReply = () => true }) {
      this.lineTerminator = new RegExp(lineTerminator.source, 'g');
      this.producesReply = producesReply;
    }

    /**
     * @brief Records data written to the controller by a client, a macro or the feeder.
     * @param data - the text written, which can hold several lines or end in the middle of one
     * @return the number of completed lines that await a reply
     */
    noteWrite(data) {
      const parts = (this.state.partialLine + String(data)).split(this.lineTerminator);

      // The text after the last line ending is a line still waiting for its end ('' if none)
      this.state.partialLine = parts.pop();

      const repliesExpected = parts.filter(line => this.producesReply(line)).length;
      this.state.unansweredLines += repliesExpected;

      return repliesExpected;
    }

    /**
     * @brief Records a reply (`ok` or `error`) to a tracked line.
     * @return false when no tracked line was waiting for a reply, true otherwise
     */
    noteReply() {
      if (this.state.unansweredLines === 0) {
        return false;
      }

      this.state.unansweredLines -= 1;
      return true;
    }

    /**
     * @brief Returns the number of tracked lines still waiting for their reply.
     * @return the number of unanswered lines
     */
    getUnansweredLineCount() {
      return this.state.unansweredLines;
    }

    /**
     * @brief Checks whether written text is waiting for the rest of its line.
     * @return true when the last write ended without a line ending
     */
    hasPartialLine() {
      return this.state.partialLine.length > 0;
    }

    /**
     * @brief Checks whether any tracked write is not finished yet.
     * @return true while a line waits for its reply or for its line ending
     */
    hasOutstandingWrites() {
      return (this.state.unansweredLines > 0) || this.hasPartialLine();
    }

    /**
     * @brief Forgets all tracked writes, e.g. after the controller was reset or the connection closed:
     *   the controller discards what it has not answered, so no reply will come for it.
     */
    reset() {
      this.state.unansweredLines = 0;
      this.state.partialLine = '';
    }

    toJSON() {
      return {
        unansweredLines: this.state.unansweredLines,
        partialLine: this.hasPartialLine(),
      };
    }
}

export default ManualWriteTracker;
