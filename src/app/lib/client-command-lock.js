import get from 'lodash/get';
import {
  WORKFLOW_STATE_PAUSED,
  WORKFLOW_STATE_RUNNING,
} from '../constants';

/**
 * @brief Checks whether the server refuses line commands from clients because of the job state, so widgets can disable controls that would only be refused. Mirrors the server's client command policy (src/server/controllers/utils/client-command-policy.js) at the level a widget can see: a running job always locks; a paused job locks unless it was paused for an M6 tool change. Whether the controller is still busy at an M6 pause is left to the widget's own machine-state check.
 * @param workflowState - the workflow state ('idle', 'running' or 'paused')
 * @param senderStatus - the last 'sender:status' payload, with holdReason ({ data: 'M6', ... } at a tool change)
 * @return true when line commands from clients are refused for the job state
 */
export const isJobLockingClientCommands = (workflowState, senderStatus) => {
  if (workflowState === WORKFLOW_STATE_RUNNING) {
    return true;
  }

  if (workflowState !== WORKFLOW_STATE_PAUSED) {
    return false;
  }

  return get(senderStatus, 'holdReason.data') !== 'M6';
};
