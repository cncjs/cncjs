import store from '../store';
import { route } from './validation';

export const get = route({}, (req, res) => {
  const list = [];

  const controllers = store.get('controllers', {});
  Object.keys(controllers).forEach((port) => {
    const controller = controllers[port];
    if (controller) {
      list.push(controller.status);
    }
  });

  res.send(list);
});
