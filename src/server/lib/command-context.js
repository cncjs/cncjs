// Macro expressions share and mutate the execution context between lines.
// The display flag belongs to the original command submission.
export const withCommandEcho = (context, echo) => (
  context?.echo === echo ? context : { ...context, echo }
);
