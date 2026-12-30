/**
 * Dedicated authenticated Socket.IO namespace (`/incidents`) for M1/M2/M4/M6.
 * Guests never receive unfiltered telemetry from the legacy `/` namespace.
 * @param {import('socket.io').Server} io
 * @param {() => ReturnType<import('./service.js').createIncidentService>} getService
 */
export function attachIncidentSocket(io, getService) {
  const nsp = io.of('/incidents');
  /** @type {Set<(info: { incidentId: string, participantId: string, role: string, isReconnect: boolean }) => void | Promise<void>>} */
  const connectListeners = new Set();
  /** @type {Set<(info: { incidentId: string, participantId: string, role: string }) => void | Promise<void>>} */
  const disconnectListeners = new Set();
  /** @type {Set<string>} */
  const seenParticipants = new Set();
  /** @type {Set<string>} */
  const voluntarilyLeft = new Set();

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

  const emitPresence = (incidentId) => {
    nsp.to(`incident:${incidentId}`).emit('incident:presence', {
      incidentId,
      connectedIds: getConnectedParticipantIds(incidentId),
    });
  };

  const getConnectedParticipantIds = (incidentId) => {
    const ids = new Set();
    for (const s of nsp.sockets.values()) {
      if (s.connected && s.data.incidentId === incidentId) ids.add(s.data.participantId);
    }
    return Array.from(ids);
  };

  nsp.on('connection', (socket) => {
    const { incidentId, participantId, role } = socket.data;
    const isReconnect = seenParticipants.has(participantId);
    seenParticipants.add(participantId);
    socket.join(`incident:${incidentId}`);
    socket.join(`participant:${participantId}`);
    emitPresence(incidentId);
    for (const listener of connectListeners) {
      Promise.resolve(listener({ incidentId, participantId, role, isReconnect })).catch((err) => {
        console.error('[incidents/socket] onConnect listener error', err);
      });
    }
    socket.on('disconnect', () => {
      emitPresence(incidentId);
      if (voluntarilyLeft.has(participantId)) return;
      for (const listener of disconnectListeners) {
        Promise.resolve(listener({ incidentId, participantId, role })).catch((err) => {
          console.error('[incidents/socket] onDisconnect listener error', err);
        });
      }
    });
  });

  return {
    getConnectedParticipantIds,
    /**
     * Broadcasts an event to every authenticated member in an incident room.
     * @param {string} incidentId
     * @param {string} event
     * @param {any} payload
     */
    emitToIncident(incidentId, event, payload) {
      nsp.to(`incident:${incidentId}`).emit(event, payload);
    },

    /**
     * Sends an event strictly to one participant's authenticated sockets.
     * @param {string} participantId
     * @param {string} event
     * @param {any} payload
     */
    emitToParticipant(participantId, event, payload) {
      nsp.to(`participant:${participantId}`).emit(event, payload);
    },

    /**
     * Marks a participant as having left voluntarily (suppressing `disconnected` event) and kicks their sockets.
     * @param {string} incidentId
     * @param {string} participantId
     */
    disconnectParticipant(incidentId, participantId) {
      voluntarilyLeft.add(participantId);
      const room = `participant:${participantId}`;
      nsp.to(room).emit('incident:left', { incidentId, participantId });
      nsp.in(room).disconnectSockets(true);
    },

    /**
     * Returns whether a participant currently has at least one live socket in `/incidents`.
     * @param {string} incidentId
     * @param {string} participantId
     * @returns {boolean}
     */
    isParticipantConnected(incidentId, participantId) {
      for (const socket of nsp.sockets.values()) {
        if (
          socket.connected &&
          socket.data.incidentId === incidentId &&
          socket.data.participantId === participantId
        ) {
          return true;
        }
      }
      return false;
    },

    /**
     * Subscribes to authenticated socket connections (including reconnects).
     * @param {(info: { incidentId: string, participantId: string, role: string }) => void | Promise<void>} listener
     */
    onConnect(listener) {
      connectListeners.add(listener);
      return () => connectListeners.delete(listener);
    },

    /**
     * Subscribes to authenticated socket disconnections.
     * @param {(info: { incidentId: string, participantId: string, role: string }) => void | Promise<void>} listener
     */
    onDisconnect(listener) {
      disconnectListeners.add(listener);
      return () => disconnectListeners.delete(listener);
    },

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
