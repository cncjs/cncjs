// The tool number for the built-in tool-change sequence (#1101 §6). The prompt names the tool from
// the program, not from the controller's parser state: when the M6 block is still waiting in the
// Sender (the receive buffer was full), the controller has not seen its T word yet and still reports
// the previous tool.

/**
 * @brief Finds the tool number in a parsed G-code block.
 * @param words - the block's words, as gcode-parser returns them with flatten (e.g. ['T2', 'M6'])
 * @return the tool number of the block's T word, or null if it has none
 */
export const findToolNumber = (words) => {
  const toolWord = (Array.isArray(words) ? words : []).find((word) => /^T\d+(\.0*)?$/i.test(String(word)));

  return toolWord ? parseInt(String(toolWord).slice(1), 10) : null;
};

/**
 * @brief Tells whether a value is a tool number.
 * @param tool - the value
 * @return true if it is a non-negative integer
 */
export const isToolNumber = (tool) => Number.isInteger(tool) && (tool >= 0);

/**
 * @brief Builds the message of the tool-change prompt.
 * @param tool - the tool number, or null if it is not known
 * @return the message, e.g. 'Tool Change T2'
 */
export const getToolChangeMessage = (tool) => {
  return isToolNumber(tool) ? `Tool Change T${tool}` : 'Tool Change';
};
