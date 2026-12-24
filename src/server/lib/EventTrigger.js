import config from '../services/configstore';

const noop = () => {};

class EventTrigger {
  constructor(callback = noop) {
    this.callback = callback || noop;
  }

  /**
   * @brief Runs the enabled hooks configured for an event.
   * @param eventKey - the event, e.g. 'gcode:start'
   * @param callback - receives (event, trigger, commands) for each hook instead of the callback
   *   given to the constructor, if set
   */
  trigger(eventKey, callback = null) {
    if (!eventKey) {
      return;
    }

    const handler = (typeof callback === 'function') ? callback : this.callback;

    const events = config.get('events', []);

    events
      .filter(event => event && event.event === eventKey)
      .forEach(options => {
        const {
          enabled = false,
          event,
          trigger,
          commands
        } = { ...options };

        if (!enabled) {
          return;
        }

        if (typeof handler === 'function') {
          handler(event, trigger, commands);
        }
      });
  }
}

export default EventTrigger;
