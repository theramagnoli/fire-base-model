import type { Firestore } from "@firebase/firestore";

let _db: Firestore;

export function initFireBaseModel(firestoreInstance: Firestore): void {
    _db = firestoreInstance;
}

export function getDb(): Firestore {
    if (!_db) throw new Error("Call initFireBaseModel() before using any model.");
    return _db;
}
