import { io } from 'socket.io-client';
import Controller from './Controller';
import { createTypedController } from './typed';

const controller = new Controller(io);

// Typed facade over the same instance; the untyped API above keeps working unchanged.
export const typedController = createTypedController(controller);

export default controller;
