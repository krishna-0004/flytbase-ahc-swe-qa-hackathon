/**
 * Pure domain access policy for M1 incidents.
 */

/**
 * Checks whether a participant is allowed to close an incident.
 * @param {{ assignedRole: string, removedAt?: Date | null } | null} participant
 * @returns {boolean}
 */
export function canCloseIncident(participant) {
  return Boolean(participant && !participant.removedAt && participant.assignedRole === 'owner');
}

/**
 * Checks whether a participant is allowed to view an incident roster.
 * @param {{ incidentId: string, removedAt?: Date | null } | null} participant
 * @param {string} incidentId
 * @returns {boolean}
 */
export function canViewRoster(participant, incidentId) {
  return Boolean(participant && !participant.removedAt && participant.incidentId === incidentId);
}
