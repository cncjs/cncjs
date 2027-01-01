class MarlinLineParserResultMachineState {
  // S_XYZ:0
  // Sent by Marlin builds with FULL_REPORT_TO_HOST_FEATURE after a position report and around
  // moves, when the machine state changes.
  static parse(line) {
    const r = line.match(/^S_XYZ:(\d+)$/);
    if (!r) {
      return null;
    }

    const payload = {
      // Marlin's machine state number, passed on as reported
      state: Number(r[1]),
    };

    return {
      type: MarlinLineParserResultMachineState,
      payload: payload
    };
  }
}

export default MarlinLineParserResultMachineState;
