export const ORG_ID = 'flytbase';
export const DRONE_ATTRIBUTES = [
    'heartbeat',
    'global_position',
    'attitude',
    'battery',
    'flight_status',
    'alerts',
    'video',
];
export const DOCK_ATTRIBUTES = ['heartbeat', 'dock'];
export function topic(orgId, deviceId, attribute) {
    return `${orgId}/${deviceId}/telemetry/${attribute}`;
}
export function parseTopic(t) {
    const parts = t.split('/');
    if (parts.length !== 4 || parts[2] !== 'telemetry')
        return null;
    return { orgId: parts[0], deviceId: parts[1], attribute: parts[3] };
}
export const DEVICES_TOPIC = 'devices';
export const CLIENT_EVENTS = {
    SUBSCRIBE: 'Subscribe',
    UNSUBSCRIBE: 'Unsubscribe',
    COMMAND: 'command',
};
export const SIM_EVENTS = {
    PUBLISH: 'publish',
};
export const FAULT_KINDS = [
    'socket-kick',
    'socket-refuse',
    'socket-delay',
    'socket-drop',
    'sim-offline',
    'video-freeze',
    'video-stutter',
    'video-degrade',
    'video-flicker',
];
