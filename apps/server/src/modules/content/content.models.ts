import { Schema, model, type Types } from 'mongoose';
import { CONTENT_STATUSES, ENQUIRY_STATUSES, FEEDBACK_STATUSES, type ContentStatus, type EnquiryStatus, type FeedbackStatus, type SiteContentDTO } from '@hms/shared';
import { publish } from '@/realtime/events';

const actor = { _id: false, userId: String, name: String };

/* ───────── Site content (draft → published) ───────── */

export interface SiteContentDoc {
  _id: string;
  draft: SiteContentDTO;
  published: SiteContentDTO | null;
  publishedAt?: Date;
  publishedBy?: { userId?: string; name: string };
  updatedBy?: { userId?: string; name: string };
  updatedAt: Date;
}

const siteSchema = new Schema<SiteContentDoc>(
  {
    _id: { type: String, default: 'site' },
    draft: { type: Schema.Types.Mixed, required: true },
    published: { type: Schema.Types.Mixed, default: null },
    publishedAt: Date,
    publishedBy: actor,
    updatedBy: actor,
  },
  { timestamps: { createdAt: false, updatedAt: true }, versionKey: false, minimize: false },
);
export const SiteContent = model<SiteContentDoc>('SiteContent', siteSchema, 'siteContent');

/* ───────── Blog posts ───────── */

export interface PostDoc {
  _id: Types.ObjectId;
  title: string;
  slug: string;
  excerpt: string;
  body: string;
  coverImage?: string;
  tags: string[];
  status: ContentStatus;
  publishedAt?: Date;
  author?: string;
  createdAt: Date;
  updatedAt: Date;
}

const postSchema = new Schema<PostDoc>(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    slug: { type: String, required: true, lowercase: true, trim: true },
    excerpt: { type: String, default: '', maxlength: 500 },
    body: { type: String, default: '', maxlength: 50_000 },
    coverImage: String,
    tags: { type: [String], default: [] },
    status: { type: String, enum: CONTENT_STATUSES, default: 'DRAFT' },
    publishedAt: Date,
    author: String,
  },
  { timestamps: true, versionKey: false },
);
postSchema.index({ slug: 1 }, { unique: true });
postSchema.index({ status: 1, publishedAt: -1 });
export const Post = model<PostDoc>('Post', postSchema, 'posts');

/* ───────── Testimonials & FAQs ───────── */

export interface TestimonialDoc {
  _id: Types.ObjectId;
  name: string;
  location?: string;
  rating: number;
  text: string;
  isPublished: boolean;
  sortOrder: number;
  feedbackId?: Types.ObjectId;
  createdAt: Date;
}

const testimonialSchema = new Schema<TestimonialDoc>(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    location: { type: String, maxlength: 100 },
    rating: { type: Number, min: 1, max: 5, default: 5 },
    text: { type: String, required: true, maxlength: 2000 },
    isPublished: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
    feedbackId: Schema.Types.ObjectId,
  },
  { timestamps: true, versionKey: false },
);
export const Testimonial = model<TestimonialDoc>('Testimonial', testimonialSchema, 'testimonials');

export interface FaqDoc {
  _id: Types.ObjectId;
  question: string;
  answer: string;
  category?: string;
  sortOrder: number;
  isPublished: boolean;
  /** Stable label the FAQ assistant classifies into, e.g. `stay.check-in-out`. */
  intent: string;
  /** Other ways guests ask the same question (FAQ assistant training phrases). */
  utterances: string[];
  keywords: string[];
  /** Offered as a one-tap question in the website chat widget. */
  isQuickReply: boolean;
  updatedAt?: Date;
}

/*
 * The FAQ assistant fields are optional for editors: FAQs added from the admin get an
 * intent derived from their id and are matched on their question until someone adds
 * utterances/keywords (see `npm run seed:chatbot`). FAQs stored before these fields
 * existed have no intent at all; the partial unique index skips them.
 */
const faqSchema = new Schema<FaqDoc>(
  {
    question: { type: String, required: true, maxlength: 300 },
    answer: { type: String, required: true, maxlength: 5000 },
    category: { type: String, maxlength: 60 },
    sortOrder: { type: Number, default: 0 },
    isPublished: { type: Boolean, default: true },
    intent: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 100,
      default(this: FaqDoc) {
        return `faq.${String(this._id)}`;
      },
    },
    utterances: { type: [{ type: String, trim: true, maxlength: 300 }], default: [] },
    keywords: { type: [{ type: String, trim: true, lowercase: true, maxlength: 60 }], default: [] },
    isQuickReply: { type: Boolean, default: false },
  },
  { timestamps: true, versionKey: false },
);
faqSchema.index({ intent: 1 }, { unique: true, partialFilterExpression: { intent: { $type: 'string' } } });
// Layer 2 of the FAQ assistant. A collection holds one text index; keywords are curated, so they weigh most.
faqSchema.index(
  { question: 'text', utterances: 'text', keywords: 'text' },
  { name: 'faq_text', weights: { keywords: 3, question: 2, utterances: 1 }, default_language: 'english' },
);
// Any write retrains the FAQ assistant (debounced by its subscriber, see wiring.ts).
const faqChanged = () => publish({ type: 'faq.changed' });
faqSchema.post('save', faqChanged);
faqSchema.post('insertMany', faqChanged);
faqSchema.post(/^(findOneAnd|update|delete|replace)/, faqChanged);
export const Faq = model<FaqDoc>('Faq', faqSchema, 'faqs');

/* ───────── Guest feedback & enquiries ───────── */

export interface FeedbackDoc {
  _id: Types.ObjectId;
  name: string;
  email?: string;
  bookingRef?: string;
  rating: number;
  message: string;
  status: FeedbackStatus;
  userId?: Types.ObjectId;
  createdAt: Date;
}

const feedbackSchema = new Schema<FeedbackDoc>(
  {
    name: { type: String, required: true, maxlength: 100 },
    email: { type: String, maxlength: 200 },
    bookingRef: { type: String, maxlength: 30 },
    rating: { type: Number, min: 1, max: 5, required: true },
    message: { type: String, required: true, maxlength: 3000 },
    status: { type: String, enum: FEEDBACK_STATUSES, default: 'NEW' },
    userId: Schema.Types.ObjectId,
  },
  { timestamps: true, versionKey: false },
);
feedbackSchema.index({ status: 1, createdAt: -1 });
export const Feedback = model<FeedbackDoc>('Feedback', feedbackSchema, 'feedback');

export interface EnquiryDoc {
  _id: Types.ObjectId;
  name: string;
  email: string;
  phone?: string;
  subject?: string;
  message: string;
  status: EnquiryStatus;
  notes?: string;
  createdAt: Date;
}

const enquirySchema = new Schema<EnquiryDoc>(
  {
    name: { type: String, required: true, maxlength: 100 },
    email: { type: String, required: true, maxlength: 200 },
    phone: { type: String, maxlength: 20 },
    subject: { type: String, maxlength: 200 },
    message: { type: String, required: true, maxlength: 5000 },
    status: { type: String, enum: ENQUIRY_STATUSES, default: 'NEW' },
    notes: { type: String, maxlength: 2000 },
  },
  { timestamps: true, versionKey: false },
);
enquirySchema.index({ status: 1, createdAt: -1 });
export const Enquiry = model<EnquiryDoc>('Enquiry', enquirySchema, 'enquiries');

/* ───────── Media library ───────── */

export interface MediaDoc {
  _id: Types.ObjectId;
  key: string;
  url: string;
  thumbUrl: string;
  originalName: string;
  mimeType: string;
  size: number;
  width: number;
  height: number;
  alt?: string;
  uploadedBy?: { userId?: string; name: string };
  createdAt: Date;
}

const mediaSchema = new Schema<MediaDoc>(
  {
    key: { type: String, required: true },
    url: { type: String, required: true },
    thumbUrl: { type: String, required: true },
    originalName: { type: String, maxlength: 200 },
    mimeType: String,
    size: Number,
    width: Number,
    height: Number,
    alt: { type: String, maxlength: 200 },
    uploadedBy: actor,
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);
mediaSchema.index({ createdAt: -1 });
export const Media = model<MediaDoc>('Media', mediaSchema, 'media');
