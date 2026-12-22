import store from '../store';
import { sendError } from './errors';
import { route, v } from './validation';

const portQuery = v.object({ port: v.string({ nonEmpty: true }) });

// The controller that owns `port`, or null after answering 404.
const getController = (port, res) => {
  const controller = store.get('controllers["' + port + '"]');
  if (!controller) {
    sendError(res, 404, 'ENOPORT', 'Controller not found');
    return null;
  }
  return controller;
};

export const upload = route({
  body: v.object({
    port: v.string({ nonEmpty: true }),
    name: v.optional(v.string()),
    // Bounded by body-parser (256 MB), not by the validator's default string length (1 MB)
    gcode: v.string({ nonEmpty: true, maxLength: Infinity }),
    context: v.optional(v.record()),
  })
}, (req, res) => {
  const { port, name, gcode, context = {} } = req.valid.body;

  const controller = getController(port, res);
  if (!controller) {
    return;
  }

  // Load G-code
  controller.command('gcode:load', name, gcode, context, (err, state) => {
    if (err) {
      const message = (err && err.message) || String(err);
      // The sender refuses G-code it cannot parse: that is the caller's input, not a server failure
      const invalid = /^Invalid G-code/.test(message);
      sendError(res, invalid ? 400 : 500, invalid ? 'EINVAL' : 'EINTERNAL', 'Failed to load G-code: ' + message);
      return;
    }

    res.send({ ...state });
  });
});

export const fetch = route({ query: portQuery }, (req, res) => {
  const controller = getController(req.valid.query.port, res);
  if (!controller) {
    return;
  }

  const { sender } = controller;

  res.send({
    ...sender.toJSON(),
    data: sender.state.gcode
  });
});

// GET with a query or POST with a form body (the client submits a form so the browser downloads the file)
export const download = route({
  query: v.object({ port: v.optional(v.string()) }),
  body: v.object({ port: v.optional(v.string()) }),
}, (req, res) => {
  const port = req.valid.query.port || req.valid.body.port;

  if (!port) {
    sendError(res, 400, 'EINVAL', 'Invalid request', [{ path: 'query.port', message: 'is required' }]);
    return;
  }

  const controller = getController(port, res);
  if (!controller) {
    return;
  }

  const { sender } = controller;

  const filename = sender.state.name || 'noname.txt';
  const content = sender.state.gcode || '';

  res.setHeader('Content-Disposition', 'attachment; filename=' + encodeURIComponent(filename));
  res.setHeader('Connection', 'close');

  res.write(content);
  res.end();
});
