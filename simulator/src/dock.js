export const DOOR_SECONDS = 3;
export class Dock {
    id;
    name;
    droneId;
    location;
    status = 'closed';
    doorTimer = 0;
    constructor(opts) {
        this.id = opts.id;
        this.name = opts.name;
        this.droneId = opts.droneId;
        this.location = { ...opts.location };
    }
    tick(dtSec, droneInAir) {
        if (droneInAir && (this.status === 'closed' || this.status === 'closing')) {
            this.status = 'opening';
            this.doorTimer = DOOR_SECONDS;
        }
        else if (!droneInAir && (this.status === 'open' || this.status === 'opening')) {
            this.status = 'closing';
            this.doorTimer = DOOR_SECONDS;
        }
        if (this.status === 'opening' || this.status === 'closing') {
            this.doorTimer -= dtSec;
            if (this.doorTimer <= 0)
                this.status = this.status === 'opening' ? 'open' : 'closed';
        }
    }
    reset() {
        this.status = 'closed';
        this.doorTimer = 0;
    }
    heartbeat(now = Date.now()) {
        return { connected: true, system_time: now, device_heartbeat_timestamp: now };
    }
    payload(wind) {
        return {
            status: this.status,
            dock_location: { ...this.location },
            weather: {
                temperature: 28,
                humidity: 55,
                rainfall: 0,
                wind: { speed: Math.round(wind.speed * 10) / 10, direction: wind.direction },
            },
        };
    }
}
