/**
 * Dedicated authenticated Socket.IO namespace (`/incidents`) for M1 roster and closure.
 * Guests never receive unfiltered telemetry from the legacy `/` namespace.
 * @param {import('socket.io').Server} io
 * @param {() => ReturnType<import('./service.js').createIncidentService>} getService
 */
export function attachIncidentSocket(io, getService) {
  const nsp = io.of('/incidents');

  nsp.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.sessionToken;
      const auth = await getService().authenticateSession(token);
      if (!auth) return next(new Error('unauthorized'));
      socket.data.incidentId = auth.incident.id;
      socket.data.participantId = auth.participant.id;
      socket.data.role = auth.participant.assignedRole;
      return next();
    } catch {
      return next(new Error('unauthorized'));
    }
  });

  nsp.on('connection', (socket) => {
    const room = `incident:${socket.data.incidentId}`;
    socket.join(room);
  });

  return {
    /**
     * Broadcasts updated participant roster to an incident room.
     * @param {string} incidentId
     * @param {any[]} participants
     */
    emitRoster(incidentId, participants) {
      nsp.to(`incident:${incidentId}`).emit('incident:roster', { incidentId, participants });
    },

    /**
     * Notifies and forcibly disconnects every socket in an incident room.
     * @param {string} incidentId
     */
    disconnectIncident(incidentId) {
      const room = `incident:${incidentId}`;
      nsp.to(room).emit('incident:closed', { incidentId });
      nsp.in(room).disconnectSockets(true);
    },
  };
}
