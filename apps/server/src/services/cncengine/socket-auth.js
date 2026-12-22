import jwt from 'jsonwebtoken';

// Socket.IO handshake authentication (replaces the unmaintained `socketio-jwt`).
//
// The token comes from `handshake.auth.token` (Socket.IO 3+ clients) or, for old
// pendants (socket.io-client 2.x, `io(url, { query: 'token=...' })`), from
// `handshake.query.token`. On success the decoded payload is exposed as
// `socket.decoded_token`, as socketio-jwt did.
export const getHandshakeToken = (handshake) => {
  const authToken = handshake && handshake.auth && handshake.auth.token;
  if (typeof authToken === 'string' && authToken) {
    return authToken;
  }
  const queryToken = handshake && handshake.query && handshake.query.token;
  if (typeof queryToken === 'string' && queryToken) {
    return queryToken;
  }
  return '';
};

export const createSocketAuth = (secret) => (socket, next) => {
  const token = getHandshakeToken(socket.handshake);
  if (!token) {
    next(new Error('Authentication error: no token'));
    return;
  }

  jwt.verify(token, secret, (err, decoded) => {
    if (err) {
      next(new Error('Authentication error: invalid token'));
      return;
    }
    socket.decoded_token = decoded;
    next();
  });
};
