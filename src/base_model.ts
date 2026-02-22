import {
    collection,
    doc,
    getDoc,
    addDoc,
    updateDoc,
    deleteDoc,
    serverTimestamp,
    type FirestoreDataConverter,
    QueryDocumentSnapshot,
    type WithFieldValue,
    type DocumentData,
    type SnapshotOptions,
    CollectionReference,
} from "firebase/firestore";
import { getDb } from "./init";
import { FireBaseModelQueryBuilder } from "./query_builder";

const PROPERTIES_METADATA_KEY = Symbol("properties");

export function property(target: any, propertyKey: string) {
    const constructor = target.constructor;

    if (!Object.prototype.hasOwnProperty.call(constructor, PROPERTIES_METADATA_KEY)) {
        const parentProperties = constructor[PROPERTIES_METADATA_KEY] || [];
        constructor[PROPERTIES_METADATA_KEY] = [...parentProperties];
    }

    constructor[PROPERTIES_METADATA_KEY].push(propertyKey);
}

export type MixinConstructor<T = {}> = new (...args: any[]) => T;

export class FireBaseModel {
    static collectionName: string;
    static softDeletes: boolean = false;
    static timestamps: boolean = true;
    static mustHaveParent: boolean = false;

    @property id!: string;
    @property createdAt?: Date;
    @property updatedAt?: Date;
    @property deletedAt?: Date | null;

    public path?: string;

    constructor(data?: any) {
        if (data) Object.assign(this, data);
    }

    static getProperties(modelConstructor: any): string[] {
        return modelConstructor[PROPERTIES_METADATA_KEY] || [];
    }

    static getCollectionRef<T extends typeof FireBaseModel>(
        this: T,
        parent?: FireBaseModel,
    ): CollectionReference<InstanceType<T>> {
        const db = getDb();

        if (!db) throw new Error("Initialize firestore first.");

        const converter = this.converter();
        console.log("calling collection() with:", db, this.collectionName);
        const ref = collection(db, this.collectionName);
        console.log("ref:", ref);

        if (this.mustHaveParent && !parent) {
            throw new Error(`Collection '${this.collectionName}' requires a parent.`);
        }

        if (parent) {
            const parentPath = parent.path
                ? parent.path
                : `${(parent.constructor as typeof FireBaseModel).collectionName}/${parent.id}`;

            return collection(getDb(), parentPath, this.collectionName).withConverter(converter);
        }

        return collection(getDb(), this.collectionName).withConverter(converter);
    }

    static converter<T extends typeof FireBaseModel>(this: T): FirestoreDataConverter<InstanceType<T>> {
        return {
            toFirestore: (model: WithFieldValue<InstanceType<T>>, _options?: any): DocumentData => {
                const properties = FireBaseModel.getProperties(this);
                const data: any = {};
                properties.forEach((prop) => {
                    const value = (model as any)[prop];
                    if (prop !== "id" && value !== undefined) {
                        data[prop] = value;
                    }
                });
                return data;
            },

            fromFirestore: (snapshot: QueryDocumentSnapshot, options: SnapshotOptions): InstanceType<T> => {
                const data = snapshot.data(options)!;
                const instance = new this();
                const payload = {
                    ...data,
                    id: snapshot.id,
                    createdAt: data.createdAt?.toDate?.() || data.createdAt,
                    updatedAt: data.updatedAt?.toDate?.() || data.updatedAt,
                    deletedAt: data.deletedAt?.toDate?.() || data.deletedAt,
                };
                Object.assign(instance, payload);
                instance.path = snapshot.ref.path;
                return instance as InstanceType<T>;
            },
        };
    }

    static query<T extends typeof FireBaseModel>(this: T, parent?: FireBaseModel): FireBaseModelQueryBuilder<T> {
        return new FireBaseModelQueryBuilder(this, parent);
    }

    static async all<T extends typeof FireBaseModel>(this: T, parent?: FireBaseModel): Promise<InstanceType<T>[]> {
        return this.query(parent).get();
    }

    static async find<T extends typeof FireBaseModel>(
        this: T,
        id: string,
        parent?: FireBaseModel,
    ): Promise<InstanceType<T> | null> {
        const colRef = this.getCollectionRef(parent as FireBaseModel);
        const docRef = doc(colRef, id);
        const snapshot = await getDoc(docRef);

        if (!snapshot.exists()) return null;

        const data = snapshot.data();
        if (this.softDeletes && data.deletedAt) return null;

        return data;
    }

    static async findOrFail<T extends typeof FireBaseModel>(
        this: T,
        id: string,
        parent?: FireBaseModel,
    ): Promise<InstanceType<T>> {
        const result = await this.find(id, parent);
        if (!result) {
            throw new Error(`Document '${id}' not found.`);
        }
        return result;
    }

    static async findBy<T extends typeof FireBaseModel>(
        this: T,
        field: string,
        value: any,
        parent?: FireBaseModel,
    ): Promise<InstanceType<T> | null> {
        return this.query(parent).where(field, "==", value).first();
    }

    static async findByOrFail<T extends typeof FireBaseModel>(
        this: T,
        field: string,
        value: any,
        parent?: FireBaseModel,
    ): Promise<InstanceType<T>> {
        const result = await this.findBy(field, value, parent);
        if (!result) {
            throw new Error(`Document with ${field}='${value}' not found.`);
        }
        return result;
    }

    static async create<T extends typeof FireBaseModel>(
        this: T,
        data: Partial<InstanceType<T>>,
        parent?: FireBaseModel,
    ): Promise<InstanceType<T>> {
        const typedColRef = this.getCollectionRef(parent as FireBaseModel);
        const rawColRef = collection(getDb(), typedColRef.path);
        const properties = FireBaseModel.getProperties(this);
        const payload: any = {};

        properties.forEach((prop) => {
            if (prop !== "id" && prop in data) {
                payload[prop] = (data as any)[prop];
            }
        });

        if (this.timestamps) {
            payload.createdAt = serverTimestamp();
            payload.updatedAt = serverTimestamp();
        }

        if (this.softDeletes) {
            payload.deletedAt = null;
        }

        const docRef = await addDoc(rawColRef, payload);
        const snapshot = await getDoc(docRef.withConverter(this.converter()));
        return snapshot.data()!;
    }

    async save(): Promise<void> {
        const Model = this.constructor as typeof FireBaseModel;
        const docRef = this.path ? doc(getDb(), this.path) : doc(getDb(), Model.collectionName, this.id);

        const properties = FireBaseModel.getProperties(Model);
        const payload: any = {};

        properties.forEach((prop) => {
            if (prop !== "id" && (this as any)[prop] !== undefined) {
                payload[prop] = (this as any)[prop];
            }
        });

        delete payload.createdAt;

        if (Model.timestamps) {
            payload.updatedAt = serverTimestamp();
        }

        await updateDoc(docRef, payload);
    }

    async delete(): Promise<void> {
        const Model = this.constructor as typeof FireBaseModel;
        const docRef = this.path ? doc(getDb(), this.path) : doc(getDb(), Model.collectionName, this.id);

        if (Model.softDeletes) {
            await updateDoc(docRef, { deletedAt: serverTimestamp() });
        } else {
            await deleteDoc(docRef);
        }
    }

    async forceDelete(): Promise<void> {
        const Model = this.constructor as typeof FireBaseModel;
        const docRef = this.path ? doc(getDb(), this.path) : doc(getDb(), Model.collectionName, this.id);

        await deleteDoc(docRef);
    }
}

export type InferModelType<T extends FireBaseModel> = {
    [K in keyof T as T[K] extends Function ? never : K]: T[K];
};
