export class RetainedStore {
    byTopic = new Map();
    set(topic, payload) {
        this.byTopic.set(topic, payload);
    }
    get(topic) {
        return this.byTopic.get(topic);
    }
    clear() {
        this.byTopic.clear();
    }
}
