import _ from 'lodash';
import { GRBL_REALTIME_COMMANDS } from '../constants';

/**
 * Whether `data` is a Grbl v1.1 realtime command (single ASCII realtime
 * character or an extended ASCII byte) and must be sent without a newline.
 *
 * @see https://github.com/gnea/grbl/blob/master/doc/markdown/commands.md#grbl-v11-realtime-commands
 */
export const isRealtimeCommand = (data) => {
  const isASCIIRealtimeCommand = _.includes(GRBL_REALTIME_COMMANDS, data);
  const isExtendedASCIIRealtimeCommand = String(data).match(/[\x80-\xff]/);
  return !!(isASCIIRealtimeCommand || isExtendedASCIIRealtimeCommand);
};

export default isRealtimeCommand;
