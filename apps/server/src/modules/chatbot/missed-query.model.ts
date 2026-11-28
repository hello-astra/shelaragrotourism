import { Schema, model, type Types } from 'mongoose';

/**
 * Questions the FAQ assistant could not answer, one row per normalised question.
 * Review them (GET /chat/missed-queries) to decide which FAQs, utterances or keywords to add.
 */
export interface MissedQueryDoc {
  _id: Types.ObjectId;
  query: string;
  count: number;
  lastAsked: Date;
  createdAt: Date;
}

const missedQuerySchema = new Schema<MissedQueryDoc>(
  {
    query: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 300 },
    count: { type: Number, default: 1, min: 1 },
    lastAsked: { type: Date, default: Date.now },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);
missedQuerySchema.index({ count: -1, lastAsked: -1 });

export const MissedQuery = model<MissedQueryDoc>('MissedQuery', missedQuerySchema, 'chatMissedQueries');
