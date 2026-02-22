import {
    doc,
    getDoc,
    getDocs,
    query,
    where,
    orderBy,
    limit,
    startAfter,
    type QueryConstraint,
    type WhereFilterOp,
    type OrderByDirection,
    getCountFromServer,
    collectionGroup,
} from "firebase/firestore";
import type { FireBaseModel } from "./base_model";
import { getDb } from "./init";

export interface PaginatedResult<T> {
    data: T[];
    meta: {
        total: number;
        lastId: string | null;
        hasMore: boolean;
    };
}

export class FireBaseModelQueryBuilder<T extends typeof FireBaseModel> {
    private constraints: QueryConstraint[] = [];
    private parent?: FireBaseModel;
    private isGroupQuery: boolean = false;

    constructor(
        private model: T,
        parentInstance?: FireBaseModel,
    ) {
        this.parent = parentInstance;
    }

    where(field: string, op: WhereFilterOp, value: any): this {
        this.constraints.push(where(field, op, value));
        return this;
    }

    orderBy(field: string, direction: OrderByDirection = "asc"): this {
        this.constraints.push(orderBy(field, direction));
        return this;
    }

    whereDateBetween(field: string, start: Date, end: Date): this {
        this.constraints.push(where(field, ">=", start));
        this.constraints.push(where(field, "<=", end));
        return this;
    }

    whereCreatedBetween(start: Date, end: Date): this {
        return this.whereDateBetween("createdAt", start, end);
    }

    whereIn(field: string, values: any[]): this {
        if (values.length === 0) return this;
        if (values.length > 30) {
            throw new Error("Firestore 'in' maxes at 30 values.");
        }
        this.constraints.push(where(field, "in", values));
        return this;
    }

    whereArrayContains(field: string, value: any): this {
        this.constraints.push(where(field, "array-contains", value));
        return this;
    }

    whereArrayContainsAny(field: string, values: any[]): this {
        if (values.length === 0) return this;
        if (values.length > 30) {
            throw new Error("Firestore 'array-contains-any' maxes at 30 values.");
        }
        this.constraints.push(where(field, "array-contains-any", values));
        return this;
    }

    static queryGroup<T extends typeof FireBaseModel>(this: T): FireBaseModelQueryBuilder<T> {
        const builder = new FireBaseModelQueryBuilder(this);
        builder.isGroupQuery = true;
        return builder;
    }

    private getRef() {
        if (this.isGroupQuery) {
            return collectionGroup(getDb(), this.model.collectionName).withConverter(this.model.converter());
        }
        return this.model.getCollectionRef(this.parent);
    }

    private applySoftDeletes() {
        if (this.model.softDeletes) {
            this.constraints.push(where("deletedAt", "==", null));
        }
    }

    async count(): Promise<number> {
        this.applySoftDeletes();
        const q = query(this.getRef(), ...this.constraints);
        const snapshot = await getCountFromServer(q);
        return snapshot.data().count;
    }

    async first(): Promise<InstanceType<T> | null> {
        this.constraints.push(limit(1));
        const results = await this.get();
        return results.length > 0 ? results[0]! : null;
    }

    async exists(): Promise<boolean> {
        const total = await this.count();
        return total > 0;
    }

    limit(count: number): this {
        this.constraints.push(limit(count));
        return this;
    }

    async get(): Promise<InstanceType<T>[]> {
        this.applySoftDeletes();
        const q = query(this.getRef(), ...this.constraints);
        const snapshot = await getDocs(q);
        return snapshot.docs.map((doc) => doc.data() as InstanceType<T>);
    }

    async paginate(pageSize: number = 10, lastId?: string): Promise<PaginatedResult<InstanceType<T>>> {
        this.applySoftDeletes();
        const ref = this.getRef();

        if (lastId) {
            const standardColRef = this.model.getCollectionRef(this.parent);
            const lastDocRef = doc(standardColRef, lastId);
            const lastDocSnap = await getDoc(lastDocRef);

            if (lastDocSnap.exists()) {
                this.constraints.push(startAfter(lastDocSnap));
            }
        }

        this.constraints.push(limit(pageSize + 1));

        const q = query(ref, ...this.constraints);
        const snapshot = await getDocs(q);
        const docs = snapshot.docs.map((doc) => doc.data() as InstanceType<T>);
        const hasMore = docs.length > pageSize;

        if (hasMore) docs.pop();

        const lastItem = docs[docs.length - 1];

        return {
            data: docs,
            meta: {
                total: docs.length,
                lastId: lastItem ? (lastItem as any).id : null,
                hasMore,
            },
        };
    }
}
