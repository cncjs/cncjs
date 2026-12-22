import logger from '../../lib/logger';

const log = logger('controller:Grbl');

/**
 * Client fan-out of one controller: the attached sockets and the single path
 * every controller-scoped event takes to reach them.
 *
 * `broadcast()` is the choke point that PLAN 2.4 (server-side `machine:state`)
 * hooks into: `onEmit()` observers run for every event, in emission order,
 * even when no socket is attached (the machine-state reducer owns state that
 * must keep accumulating without clients, e.g. WCO caching). Direct
 * `socket.emit()` calls (the replay on attach, see `GrblController#addConnection`)
 * and the global `engine.io.emit('serialport:change')` broadcasts deliberately
 * do not pass through here; they are not part of the machine model.
 *
 * Plain JS and Grbl-agnostic so Marlin/Smoothie/TinyG can adopt it later.
 */
class ClientHub {
  // socket.id -> socket
  sockets = {};

  observers = [];

  afterObservers = [];

  add(socket) {
    log.debug(`Add socket connection: id=${socket.id}`);
    this.sockets[socket.id] = socket;
  }

  remove(socket) {
    log.debug(`Remove socket connection: id=${socket.id}`);
    this.sockets[socket.id] = undefined;
    delete this.sockets[socket.id];
  }

  // Drops every socket (controller destroyed).
  clear() {
    this.sockets = {};
  }

  ids() {
    return Object.keys(this.sockets);
  }

  /**
   * Registers an observer called with `(eventName, ...args)` before the event
   * is delivered to the sockets. Returns an unsubscribe function.
   */
  onEmit(observer) {
    this.observers.push(observer);
    return () => {
      this.observers = this.observers.filter(o => o !== observer);
    };
  }

  /**
   * Like `onEmit()`, but called after the event reached the sockets. Used to publish
   * derived events (`machine:state`) strictly behind the legacy event that caused them.
   */
  afterEmit(observer) {
    this.afterObservers.push(observer);
    return () => {
      this.afterObservers = this.afterObservers.filter(o => o !== observer);
    };
  }

  broadcast(eventName, ...args) {
    this.observers.forEach(observer => observer(eventName, ...args));

    Object.keys(this.sockets).forEach(id => {
      const socket = this.sockets[id];
      socket.emit(eventName, ...args);
    });

    this.afterObservers.forEach(observer => observer(eventName, ...args));
  }
}

export default ClientHub;
