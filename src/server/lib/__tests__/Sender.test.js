/* eslint-env jest */
import fs from 'fs';
import path from 'path';
import Sender, {
  SP_TYPE_SEND_RESPONSE,
  SP_TYPE_CHAR_COUNTING
} from '../Sender';

describe('Sender', () => {
  describe('null streaming protocol', () => {
    test('should create sender with null protocol', () => {
      const sender = new Sender(null);
      expect(sender.sp).toEqual(null);
    });
  });

  describe('send-response streaming protocol', () => {
    test('should process G-code file', () => {
      return new Promise((resolve) => {
        const sender = new Sender(SP_TYPE_SEND_RESPONSE);
        expect(sender.sp.type).toEqual(SP_TYPE_SEND_RESPONSE);

        const file = path.resolve(__dirname, '__fixtures__/jsdc.gcode');
        const content = fs.readFileSync(file, 'utf8');
        const context = {
          xmin: 0,
          xmax: 100,
          ymin: 0,
          ymax: 100,
          zmin: -2,
          zmax: 50
        };
        const ok = sender.load(path.basename(file), content, context);
        expect(ok).toEqual(true);

        expect(sender.toJSON()).toEqual({
          sp: SP_TYPE_SEND_RESPONSE,
          hold: false,
          holdReason: null,
          name: path.basename(file),
          context: context,
          size: sender.state.gcode.length,
          total: sender.state.total,
          sent: 0,
          received: 0,
          startTime: sender.state.startTime,
          finishTime: sender.state.finishTime,
          elapsedTime: sender.state.elapsedTime,
          remainingTime: sender.state.remainingTime
        });

        sender.on('data', () => {
          sender.ack();
        });

        sender.on('end', () => {
          expect(sender.toJSON()).toEqual({
            sp: SP_TYPE_SEND_RESPONSE,
            hold: false,
            holdReason: null,
            name: path.basename(file),
            context: context,
            size: sender.state.gcode.length,
            total: sender.state.total,
            sent: sender.state.sent,
            received: sender.state.received,
            startTime: sender.state.startTime,
            finishTime: sender.state.finishTime,
            elapsedTime: sender.state.elapsedTime,
            remainingTime: sender.state.remainingTime
          });

          sender.unload();

          expect(sender.sp.type).toEqual(SP_TYPE_SEND_RESPONSE);
          expect(sender.state).toEqual({
            name: '',
            hold: false,
            holdReason: null,
            context: {},
            gcode: '',
            lines: [],
            total: 0,
            sent: 0,
            received: 0,
            startTime: 0,
            finishTime: 0,
            elapsedTime: 0,
            remainingTime: 0
          });
          expect(sender.toJSON()).toEqual({
            sp: SP_TYPE_SEND_RESPONSE,
            hold: false,
            holdReason: null,
            name: '',
            context: {},
            size: 0,
            total: 0,
            sent: 0,
            received: 0,
            startTime: 0,
            finishTime: 0,
            elapsedTime: 0,
            remainingTime: 0
          });

          resolve();
        });

        while (sender.state.sent < sender.state.total) {
          sender.next();
        }
      });
    });
  });

  describe('character-counting streaming protocol', () => {
    test('should process G-code file with buffer management', () => {
      return new Promise((resolve) => {
        const sender = new Sender(SP_TYPE_CHAR_COUNTING, {
        bufferSize: 256
      });
      expect(sender.sp.type).toEqual(SP_TYPE_CHAR_COUNTING);

      // Validation
      sender.sp.bufferSize = 0;
      expect(sender.sp.bufferSize).toEqual(256);
      sender.sp.bufferSize = 128;
      expect(sender.sp.bufferSize).toEqual(128);
      sender.sp.dataLength = 120;
      sender.sp.bufferSize = 100;
      expect(sender.sp.bufferSize).toEqual(120); // Cannot reduce below data length
      sender.sp.clear();
      sender.sp.bufferSize = 256;
      expect(sender.sp.bufferSize).toEqual(256);
      expect(sender.sp.dataLength).toEqual(0);
      expect(sender.sp.queue.length).toEqual(0);
      expect(sender.sp.line).toEqual('');

      const file = path.resolve(__dirname, '__fixtures__/jsdc.gcode');
      const content = fs.readFileSync(file, 'utf8');
      const context = {
        xmin: 0,
        xmax: 100,
        ymin: 0,
        ymax: 100,
        zmin: -2,
        zmax: 50
      };
      const ok = sender.load(path.basename(file), content, context);
      expect(ok).toEqual(true);

      expect(sender.toJSON()).toEqual({
        sp: SP_TYPE_CHAR_COUNTING,
        hold: false,
        holdReason: null,
        name: path.basename(file),
        context: context,
        size: sender.state.gcode.length,
        total: sender.state.total,
        sent: 0,
        received: 0,
        startTime: sender.state.startTime,
        finishTime: sender.state.finishTime,
        elapsedTime: sender.state.elapsedTime,
        remainingTime: sender.state.remainingTime
      });

      sender.on('data', () => {
        sender.ack();
      });

      sender.on('end', () => {
        expect(sender.toJSON()).toEqual({
          sp: SP_TYPE_CHAR_COUNTING,
          hold: false,
          holdReason: null,
          name: path.basename(file),
          context: context,
          size: sender.state.gcode.length,
          total: sender.state.total,
          sent: sender.state.sent,
          received: sender.state.received,
          startTime: sender.state.startTime,
          finishTime: sender.state.finishTime,
          elapsedTime: sender.state.elapsedTime,
          remainingTime: sender.state.remainingTime
        });

        sender.unload();

        expect(sender.sp.type).toEqual(SP_TYPE_CHAR_COUNTING);
        expect(sender.state).toEqual({
          hold: false,
          holdReason: null,
          name: '',
          gcode: '',
          context: {},
          lines: [],
          total: 0,
          sent: 0,
          received: 0,
          startTime: 0,
          finishTime: 0,
          elapsedTime: 0,
          remainingTime: 0
        });
        expect(sender.toJSON()).toEqual({
          sp: SP_TYPE_CHAR_COUNTING,
          hold: false,
          holdReason: null,
          name: '',
          context: {},
          size: 0,
          total: 0,
          sent: 0,
          received: 0,
          startTime: 0,
          finishTime: 0,
          elapsedTime: 0,
          remainingTime: 0
        });

        resolve();
      });

      while (sender.state.sent < sender.state.total) {
        sender.next();
      }
      });
    });
  });

  describe('character-counting receive buffer accounting', () => {
    // Each line takes 7 bytes with its newline; a buffer of 20 bytes holds two
    const setup = (options = {}) => {
      const sender = new Sender(SP_TYPE_CHAR_COUNTING, { bufferSize: 20, ...options });
      const lines = [];
      sender.on('data', (line) => lines.push(line));
      return { sender, lines };
    };

    test('next() sends only into free space; without a reply it sends nothing more', () => {
      const { sender, lines } = setup();
      sender.load('test', 'G0 X10\nG0 X20\nG0 X30\nG0 X40');

      sender.next();
      expect(lines).toEqual(['G0 X10\n', 'G0 X20\n']);
      expect(sender.sp.dataLength).toBe(14);

      // e.g. Resume: no reply has arrived, so no space was freed
      sender.next();
      expect(lines).toHaveLength(2);
      expect(sender.sp.dataLength).toBe(14);
      expect(sender.sp.queue).toEqual([7, 7]);
      expect(sender.state.received).toBe(0);
    });

    test('ack() frees the oldest line\'s bytes once, and next() fills that space', () => {
      const { sender, lines } = setup();
      sender.load('test', 'G0 X10\nG0 X20\nG0 X30\nG0 X40');
      sender.next();

      expect(sender.ack()).toBe(true);
      expect(sender.state.received).toBe(1);
      expect(sender.sp.dataLength).toBe(7);
      expect(sender.sp.queue).toEqual([7]);

      sender.next();
      expect(lines).toEqual(['G0 X10\n', 'G0 X20\n', 'G0 X30\n']);
      expect(sender.sp.queue).toEqual([7, 7]);
    });

    test('an empty line after filtering takes no space and frees no other line\'s space', () => {
      const dataFilter = (line) => ((line === 'M0') ? '' : line);
      const { sender, lines } = setup({ dataFilter });
      sender.load('test', 'G0 X10\nM0\nG0 X20');

      sender.next();

      expect(lines).toEqual(['G0 X10\n', 'G0 X20\n']);
      expect(sender.state.sent).toBe(3);
      expect(sender.state.received).toBe(1);
      expect(sender.sp.queue).toEqual([7, 7]);
      expect(sender.sp.dataLength).toBe(14);
    });

    test('a line that waits for space is filtered once', () => {
      // The filter pauses at an M0, like the controllers' filters do (#1099)
      const filtered = [];
      const dataFilter = (line) => {
        filtered.push(line);
        return line;
      };
      const { sender, lines } = setup({ dataFilter });
      sender.load('test', 'G0 X10\nG0 X20\nM0 (pause)\nG0 X30');

      sender.next();
      expect(lines).toEqual(['G0 X10\n', 'G0 X20\n']);
      expect(filtered).toEqual(['G0 X10', 'G0 X20', 'M0 (pause)']);

      // The M0 waits for space; a Resume without a reply leaves it waiting
      sender.next();
      expect(filtered).toEqual(['G0 X10', 'G0 X20', 'M0 (pause)']);

      // A reply frees space: the M0 goes out as filtered, and the next line waits in turn
      sender.ack();
      sender.next();
      expect(lines).toEqual(['G0 X10\n', 'G0 X20\n', 'M0 (pause)\n']);
      expect(filtered).toEqual(['G0 X10', 'G0 X20', 'M0 (pause)', 'G0 X30']);
      expect(sender.state.sent).toBe(3);
    });
  });
});
