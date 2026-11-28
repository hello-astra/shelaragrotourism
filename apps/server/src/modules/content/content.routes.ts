import type { Request } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { CONTENT_STATUSES, ENQUIRY_STATUSES, FEEDBACK_STATUSES, type SiteContentDTO } from '@hms/shared';
import { env } from '@/config/env';
import type { Actor } from '@/core/context';
import { badRequest, conflict, isDuplicateKeyError, notFound } from '@/core/errors';
import { defineModule, idParams, pagination, route } from '@/core/http';
import { searchRegex, slugify } from '@/core/strings';
import { writeAudit } from '@/modules/audit/audit.service';
import { signPurposeToken, verifyPurposeToken } from '@/modules/auth/tokens';
import { advanceEnabled, guaranteePolicyLines } from '@/modules/bookings/guarantee';
import { notifyStaff } from '@/modules/notifications/notifications.service';
import { Promotion } from '@/modules/pricing/pricing.models';
import { RoomCategory } from '@/modules/rooms/rooms.models';
import { getSettings, hotelToday } from '@/modules/settings/settings.service';
import { DEFAULT_SITE_CONTENT } from './content.defaults';
import { Enquiry, Faq, Feedback, Media, Post, SiteContent, Testimonial } from './content.models';
import { deleteMedia, storeImage } from './media.service';

/* ───────── Schemas ───────── */

const url = z.string().trim().max(500).refine((u) => u === '' || u.startsWith('/uploads/') || /^https:\/\//.test(u), 'Use an uploaded image or an https URL');
const optionalUrl = url.optional();

export const siteContentSchema = z.object({
  brand: z.object({ hotelName: z.string().trim().min(2).max(120), tagline: z.string().trim().max(200), logoUrl: optionalUrl, faviconUrl: optionalUrl }),
  hero: z.object({
    banners: z
      .array(
        z.object({
          id: z.string().max(40),
          imageUrl: url,
          title: z.string().trim().max(120),
          subtitle: z.string().trim().max(300).optional(),
          ctaLabel: z.string().trim().max(40).optional(),
          ctaLink: z.string().trim().max(300).optional(),
        }),
      )
      .max(8),
  }),
  intro: z.object({ eyebrow: z.string().trim().max(60).optional(), title: z.string().trim().max(160), body: z.string().trim().max(4000), imageUrl: optionalUrl }),
  highlights: z.array(z.object({ icon: z.string().trim().max(40), title: z.string().trim().max(80), description: z.string().trim().max(400) })).max(12),
  amenities: z.array(z.string().trim().min(1).max(60)).max(60),
  gallery: z.array(z.object({ url, alt: z.string().trim().max(200).optional() })).max(60),
  featuredCategoryIds: z.array(z.string().regex(/^[0-9a-f]{24}$/i)).max(12),
  contact: z.object({
    phone: z.string().trim().max(30),
    email: z.string().trim().max(200),
    whatsapp: z.string().trim().max(30).optional(),
    addressLine: z.string().trim().max(300),
    city: z.string().trim().max(80),
    state: z.string().trim().max(80),
    postalCode: z.string().trim().max(12),
    country: z.string().trim().max(60),
    mapEmbedUrl: z
      .string()
      .trim()
      .max(1000)
      .refine((u) => u === '' || /^https:\/\/(www\.)?google\.[a-z.]+\/maps|^https:\/\/maps\.google\.[a-z.]+\//.test(u), 'Use a Google Maps embed URL')
      .optional(),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
  }),
  social: z.object({
    instagram: optionalUrl,
    facebook: optionalUrl,
    x: optionalUrl,
    youtube: optionalUrl,
    tripadvisor: optionalUrl,
  }),
  seo: z.object({ title: z.string().trim().max(120), description: z.string().trim().max(300), keywords: z.array(z.string().trim().max(40)).max(30), ogImage: optionalUrl }),
  policies: z.object({
    checkInTime: z.string().max(10),
    checkOutTime: z.string().max(10),
    houseRules: z.array(z.string().trim().max(300)).max(30),
    cancellationSummary: z.string().trim().max(2000),
  }),
  footer: z.object({ about: z.string().trim().max(600) }),
});

const postBody = z.object({
  title: z.string().trim().min(3).max(200),
  slug: z.string().trim().max(120).optional(),
  excerpt: z.string().trim().max(500).default(''),
  body: z.string().max(50_000).default(''),
  coverImage: optionalUrl,
  tags: z.array(z.string().trim().max(40)).max(10).default([]),
  status: z.enum(CONTENT_STATUSES).default('DRAFT'),
  author: z.string().trim().max(100).optional(),
});

const testimonialBody = z.object({
  name: z.string().trim().min(2).max(100),
  location: z.string().trim().max(100).optional(),
  rating: z.number().int().min(1).max(5).default(5),
  text: z.string().trim().min(10).max(2000),
  isPublished: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
});

const faqBody = z.object({
  question: z.string().trim().min(5).max(300),
  answer: z.string().trim().min(2).max(5000),
  category: z.string().trim().max(60).optional(),
  sortOrder: z.number().int().default(0),
  isPublished: z.boolean().default(true),
});

/* ───────── Site content helpers ───────── */

async function siteState() {
  const doc = await SiteContent.findById('site').lean();
  const draft = doc?.draft ?? DEFAULT_SITE_CONTENT;
  const published = doc?.published ?? null;
  return {
    draft,
    published,
    publishedAt: doc?.publishedAt,
    publishedBy: doc?.publishedBy,
    updatedAt: doc?.updatedAt,
    hasUnpublishedChanges: JSON.stringify(draft) !== JSON.stringify(published),
  };
}

function isPreview(req: Request): boolean {
  const token = req.header('X-Preview-Token');
  if (!token) return false;
  verifyPurposeToken(token, 'preview');
  return true;
}

async function crudAudit(actor: Actor, action: string, entityType: string, id: string, ref: string) {
  await writeAudit({ actor, action, entityType, entityId: id, entityRef: ref, summary: `${action.split('.')[1].replace('_', ' ')}: ${ref}` });
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 5 },
});

/* ═════════════ Admin routes ═════════════ */

export const contentRoutes = defineModule({
  prefix: 'admin/content',
  tag: 'Website content',
  routes: [
    route({ method: 'get', path: '/site', summary: 'Site content: draft, published version and change flag', permission: 'content:manage', handler: () => siteState() }),
    route({
      method: 'put',
      path: '/site/draft',
      summary: 'Save the draft site content (not visible until published)',
      permission: 'content:manage',
      body: siteContentSchema,
      handler: async ({ body, user }) => {
        await SiteContent.updateOne({ _id: 'site' }, { $set: { draft: body, updatedBy: { userId: user.userId, name: user.name } } }, { upsert: true });
        return siteState();
      },
    }),
    route({
      method: 'post',
      path: '/site/publish',
      summary: 'Publish the draft to the website',
      permission: 'content:manage',
      handler: async ({ user }) => {
        const state = await siteState();
        await SiteContent.updateOne(
          { _id: 'site' },
          { $set: { draft: state.draft, published: state.draft, publishedAt: new Date(), publishedBy: { userId: user.userId, name: user.name } } },
          { upsert: true },
        );
        await writeAudit({ actor: user, action: 'content.published', entityType: 'SiteContent', entityId: 'site', summary: 'Published website content', before: state.published, after: state.draft });
        return siteState();
      },
    }),
    route({
      method: 'post',
      path: '/site/discard',
      summary: 'Discard draft changes (revert to the published version)',
      permission: 'content:manage',
      handler: async () => {
        const state = await siteState();
        if (!state.published) throw badRequest('NOTHING_PUBLISHED', 'There is no published version to revert to');
        await SiteContent.updateOne({ _id: 'site' }, { $set: { draft: state.published } });
        return siteState();
      },
    }),
    route({
      method: 'post',
      path: '/preview-token',
      summary: 'Short-lived token that lets the website render draft content',
      permission: 'content:manage',
      handler: ({ user }) => ({ token: signPurposeToken({ typ: 'preview', sub: user.userId }, 3600), expiresIn: 3600, webUrl: env.WEB_URL }),
    }),

    /* ── Blog ── */
    route({
      method: 'get',
      path: '/posts',
      summary: 'List blog posts',
      permission: 'content:manage',
      query: z.object({ q: z.string().max(100).optional(), status: z.enum(CONTENT_STATUSES).optional(), ...pagination }),
      handler: async ({ query }) => {
        const filter: Record<string, unknown> = {};
        if (query.status) filter.status = query.status;
        if (query.q) filter.title = searchRegex(query.q);
        const [items, total] = await Promise.all([
          Post.find(filter).sort({ updatedAt: -1 }).skip((query.page - 1) * query.pageSize).limit(query.pageSize).lean(),
          Post.countDocuments(filter),
        ]);
        return { items, total, page: query.page, pageSize: query.pageSize };
      },
    }),
    route({ method: 'get', path: '/posts/:id', summary: 'Get a blog post', permission: 'content:manage', params: idParams, handler: async ({ params }) => (await Post.findById(params.id).lean()) ?? Promise.reject(notFound('Post')) }),
    route({
      method: 'post',
      path: '/posts',
      summary: 'Create a blog post',
      permission: 'content:manage',
      body: postBody,
      status: 201,
      handler: async ({ body, user }) => {
        try {
          const post = await Post.create({ ...body, slug: slugify(body.slug || body.title), publishedAt: body.status === 'PUBLISHED' ? new Date() : undefined, author: body.author ?? user.name });
          await crudAudit(user, 'content.post_created', 'Post', String(post._id), post.title);
          return post.toObject();
        } catch (err) {
          if (isDuplicateKeyError(err, 'slug')) throw conflict('DUPLICATE_SLUG', 'Another post uses this URL slug');
          throw err;
        }
      },
    }),
    route({
      method: 'patch',
      path: '/posts/:id',
      summary: 'Update a blog post',
      permission: 'content:manage',
      params: idParams,
      body: postBody.partial(),
      handler: async ({ params, body, user }) => {
        const before = await Post.findById(params.id).lean();
        if (!before) throw notFound('Post');
        const set: Record<string, unknown> = { ...body };
        if (body.slug !== undefined) set.slug = slugify(body.slug || before.title);
        if (body.status === 'PUBLISHED' && !before.publishedAt) set.publishedAt = new Date();
        const post = await Post.findByIdAndUpdate(params.id, { $set: set }, { new: true }).lean().catch((err) => {
          if (isDuplicateKeyError(err, 'slug')) throw conflict('DUPLICATE_SLUG', 'Another post uses this URL slug');
          throw err;
        });
        await crudAudit(user, 'content.post_updated', 'Post', params.id, before.title);
        return post;
      },
    }),
    route({
      method: 'delete',
      path: '/posts/:id',
      summary: 'Delete a blog post',
      permission: 'content:manage',
      params: idParams,
      handler: async ({ params, user }) => {
        const post = await Post.findByIdAndDelete(params.id).lean();
        if (!post) throw notFound('Post');
        await crudAudit(user, 'content.post_deleted', 'Post', params.id, post.title);
      },
    }),

    /* ── Testimonials ── */
    route({ method: 'get', path: '/testimonials', summary: 'List testimonials', permission: 'content:manage', handler: () => Testimonial.find().sort({ sortOrder: 1, createdAt: -1 }).lean() }),
    route({
      method: 'post',
      path: '/testimonials',
      summary: 'Add a testimonial',
      permission: 'content:manage',
      body: testimonialBody,
      status: 201,
      handler: async ({ body }) => (await Testimonial.create(body)).toObject(),
    }),
    route({
      method: 'patch',
      path: '/testimonials/:id',
      summary: 'Update a testimonial',
      permission: 'content:manage',
      params: idParams,
      body: testimonialBody.partial(),
      handler: async ({ params, body }) => (await Testimonial.findByIdAndUpdate(params.id, { $set: body }, { new: true }).lean()) ?? Promise.reject(notFound('Testimonial')),
    }),
    route({
      method: 'delete',
      path: '/testimonials/:id',
      summary: 'Delete a testimonial',
      permission: 'content:manage',
      params: idParams,
      handler: async ({ params }) => {
        if (!(await Testimonial.findByIdAndDelete(params.id))) throw notFound('Testimonial');
      },
    }),

    /* ── FAQs ── */
    route({ method: 'get', path: '/faqs', summary: 'List FAQs', permission: 'content:manage', handler: () => Faq.find().sort({ sortOrder: 1 }).lean() }),
    route({ method: 'post', path: '/faqs', summary: 'Add an FAQ', permission: 'content:manage', body: faqBody, status: 201, handler: async ({ body }) => (await Faq.create(body)).toObject() }),
    route({
      method: 'patch',
      path: '/faqs/:id',
      summary: 'Update an FAQ',
      permission: 'content:manage',
      params: idParams,
      body: faqBody.partial(),
      handler: async ({ params, body }) => (await Faq.findByIdAndUpdate(params.id, { $set: body }, { new: true }).lean()) ?? Promise.reject(notFound('FAQ')),
    }),
    route({
      method: 'delete',
      path: '/faqs/:id',
      summary: 'Delete an FAQ',
      permission: 'content:manage',
      params: idParams,
      handler: async ({ params }) => {
        if (!(await Faq.findByIdAndDelete(params.id))) throw notFound('FAQ');
      },
    }),
    route({
      method: 'post',
      path: '/reorder',
      summary: 'Reorder testimonials or FAQs',
      permission: 'content:manage',
      body: z.object({ collection: z.enum(['testimonials', 'faqs']), ids: z.array(z.string().regex(/^[0-9a-f]{24}$/i)).max(200) }),
      handler: async ({ body }) => {
        const model = body.collection === 'faqs' ? Faq : Testimonial;
        await Promise.all(body.ids.map((id, i) => (model as typeof Faq).updateOne({ _id: id }, { $set: { sortOrder: i } })));
      },
    }),

    /* ── Guest feedback ── */
    route({
      method: 'get',
      path: '/feedback',
      summary: 'Guest feedback inbox',
      permission: 'content:manage',
      query: z.object({ status: z.enum(FEEDBACK_STATUSES).optional(), ...pagination }),
      handler: async ({ query }) => {
        const filter = query.status ? { status: query.status } : {};
        const [items, total] = await Promise.all([
          Feedback.find(filter).sort({ createdAt: -1 }).skip((query.page - 1) * query.pageSize).limit(query.pageSize).lean(),
          Feedback.countDocuments(filter),
        ]);
        return { items, total, page: query.page, pageSize: query.pageSize };
      },
    }),
    route({
      method: 'patch',
      path: '/feedback/:id',
      summary: 'Update feedback status',
      permission: 'content:manage',
      params: idParams,
      body: z.object({ status: z.enum(FEEDBACK_STATUSES) }),
      handler: async ({ params, body }) => (await Feedback.findByIdAndUpdate(params.id, { $set: body }, { new: true }).lean()) ?? Promise.reject(notFound('Feedback')),
    }),
    route({
      method: 'post',
      path: '/feedback/:id/publish',
      summary: 'Publish feedback as a testimonial',
      permission: 'content:manage',
      params: idParams,
      body: z.object({ text: z.string().trim().min(10).max(2000).optional(), location: z.string().trim().max(100).optional() }),
      status: 201,
      handler: async ({ params, body }) => {
        const fb = await Feedback.findById(params.id).lean();
        if (!fb) throw notFound('Feedback');
        if (await Testimonial.exists({ feedbackId: fb._id })) throw conflict('ALREADY_PUBLISHED', 'This feedback is already published');
        const t = await Testimonial.create({ name: fb.name, rating: fb.rating, text: body.text ?? fb.message, location: body.location, feedbackId: fb._id, isPublished: true });
        await Feedback.updateOne({ _id: fb._id }, { $set: { status: 'PUBLISHED' } });
        return t.toObject();
      },
    }),

    /* ── Enquiries ── */
    route({
      method: 'get',
      path: '/enquiries',
      summary: 'Contact form enquiries',
      permission: 'content:manage',
      query: z.object({ status: z.enum(ENQUIRY_STATUSES).optional(), ...pagination }),
      handler: async ({ query }) => {
        const filter = query.status ? { status: query.status } : {};
        const [items, total] = await Promise.all([
          Enquiry.find(filter).sort({ createdAt: -1 }).skip((query.page - 1) * query.pageSize).limit(query.pageSize).lean(),
          Enquiry.countDocuments(filter),
        ]);
        return { items, total, page: query.page, pageSize: query.pageSize };
      },
    }),
    route({
      method: 'patch',
      path: '/enquiries/:id',
      summary: 'Update enquiry status or notes',
      permission: 'content:manage',
      params: idParams,
      body: z.object({ status: z.enum(ENQUIRY_STATUSES).optional(), notes: z.string().trim().max(2000).optional() }),
      handler: async ({ params, body }) => (await Enquiry.findByIdAndUpdate(params.id, { $set: body }, { new: true }).lean()) ?? Promise.reject(notFound('Enquiry')),
    }),
  ],
});

export const mediaRoutes = defineModule({
  prefix: 'admin/media',
  tag: 'Media',
  routes: [
    route({
      method: 'get',
      path: '/',
      summary: 'Media library',
      anyPermission: ['content:manage', 'rooms:manage'],
      query: z.object(pagination),
      handler: async ({ query }) => {
        const [items, total] = await Promise.all([
          Media.find().sort({ createdAt: -1 }).skip((query.page - 1) * query.pageSize).limit(query.pageSize).lean(),
          Media.countDocuments(),
        ]);
        return { items, total, page: query.page, pageSize: query.pageSize };
      },
    }),
    route({
      method: 'post',
      path: '/',
      summary: 'Upload an image (multipart field "file"); it is validated, re-encoded to WebP and stripped of metadata',
      anyPermission: ['content:manage', 'rooms:manage'],
      middleware: [upload.single('file')],
      status: 201,
      openapi: {
        requestBody: {
          required: true,
          content: { 'multipart/form-data': { schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' }, alt: { type: 'string' } }, required: ['file'] } } },
        },
      },
      handler: async ({ req, user }) => {
        if (!req.file) throw badRequest('NO_FILE', 'Attach an image in the "file" field');
        const alt = typeof req.body?.alt === 'string' ? req.body.alt.slice(0, 200) : undefined;
        return storeImage(req.file, user, alt);
      },
    }),
    route({
      method: 'patch',
      path: '/:id',
      summary: 'Update alt text',
      anyPermission: ['content:manage', 'rooms:manage'],
      params: idParams,
      body: z.object({ alt: z.string().trim().max(200) }),
      handler: async ({ params, body }) => (await Media.findByIdAndUpdate(params.id, { $set: body }, { new: true }).lean()) ?? Promise.reject(notFound('Image')),
    }),
    route({
      method: 'delete',
      path: '/:id',
      summary: 'Delete an unused image',
      anyPermission: ['content:manage', 'rooms:manage'],
      params: idParams,
      handler: async ({ params, user }) => {
        await deleteMedia(params.id, user);
      },
    }),
  ],
});

/* ═════════════ Public website content ═════════════ */

function publicCategory(c: Record<string, unknown>) {
  const { createdAt: _c, updatedAt: _u, isActive: _a, ...rest } = c;
  return rest;
}

export const publicContentRoutes = defineModule({
  prefix: 'public',
  tag: 'Public content',
  routes: [
    route({
      method: 'get',
      path: '/site',
      summary: 'Published site content (or the draft with a valid X-Preview-Token) and booking settings',
      handler: async ({ req }) => {
        const [state, settings] = await Promise.all([siteState(), getSettings()]);
        const preview = isPreview(req);
        const content: SiteContentDTO = preview ? state.draft : (state.published ?? state.draft);
        return {
          content,
          preview,
          booking: {
            currency: settings.hotel.currency,
            timezone: settings.hotel.timezone,
            checkInTime: settings.hotel.checkInTime,
            checkOutTime: settings.hotel.checkOutTime,
            maxRoomsPerBooking: settings.booking.maxRoomsPerBooking,
            maxNights: settings.booking.maxNights,
            maxAdvanceDays: settings.booking.maxAdvanceDays,
            holdMinutes: settings.booking.holdMinutes,
            guestPaymentMethods: settings.payments.guestMethods,
            upiEnabled: Boolean(settings.payments.upiVpa),
            cancellationPolicy: settings.cancellation.policyText,
            allowGuestCancellation: settings.cancellation.allowGuestCancellation,
            guarantee: {
              advanceEnabled: advanceEnabled(settings),
              advancePercent: settings.guarantee.advancePercent,
              minAdvance: settings.guarantee.minAdvance,
              advanceDueHours: settings.guarantee.advanceDueHours,
              payAtHotelOtp: settings.guarantee.payAtHotelOtp,
              payAtHotelMaxRooms: settings.guarantee.payAtHotelMaxRooms,
              payAtHotelMaxNights: settings.guarantee.payAtHotelMaxNights,
            },
            guaranteePolicy: guaranteePolicyLines(settings),
            today: await hotelToday(),
            // How guests book: this site's checkout, or the hotel's Stayflexi booking engine.
            engine:
              settings.channels.websiteBookingMode === 'STAYFLEXI_EMBED' && settings.channels.bookingEngineUrl
                ? { mode: 'STAYFLEXI_EMBED' as const, url: settings.channels.bookingEngineUrl, display: settings.channels.bookingEngineDisplay }
                : { mode: 'NATIVE' as const },
          },
        };
      },
    }),
    route({
      method: 'get',
      path: '/categories',
      summary: 'Room categories shown on the website',
      handler: async () => (await RoomCategory.find({ isActive: true }).sort({ sortOrder: 1, name: 1 }).lean()).map(publicCategory),
    }),
    route({
      method: 'get',
      path: '/categories/:slug',
      summary: 'One room category',
      params: z.object({ slug: z.string().max(80) }),
      handler: async ({ params }) => {
        const c = await RoomCategory.findOne({ slug: params.slug.toLowerCase(), isActive: true }).lean();
        if (!c) throw notFound('Room category');
        return publicCategory(c);
      },
    }),
    route({
      method: 'get',
      path: '/promotions',
      summary: 'Current offers',
      handler: async () => {
        const today = await hotelToday();
        const promos = await Promotion.find({ isActive: true, showOnWebsite: true, channels: 'WEBSITE' }).sort({ priority: -1 }).lean();
        return promos.filter((p) => (!p.bookFrom || p.bookFrom <= today) && (!p.bookTo || p.bookTo >= today));
      },
    }),
    route({
      method: 'get',
      path: '/posts',
      summary: 'Published blog posts',
      query: z.object({ tag: z.string().max(40).optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(24).default(9) }),
      handler: async ({ query }) => {
        const filter: Record<string, unknown> = { status: 'PUBLISHED' };
        if (query.tag) filter.tags = query.tag;
        const [items, total] = await Promise.all([
          Post.find(filter, { body: 0 }).sort({ publishedAt: -1 }).skip((query.page - 1) * query.pageSize).limit(query.pageSize).lean(),
          Post.countDocuments(filter),
        ]);
        return { items, total, page: query.page, pageSize: query.pageSize };
      },
    }),
    route({
      method: 'get',
      path: '/posts/:slug',
      summary: 'One blog post (drafts visible with X-Preview-Token)',
      params: z.object({ slug: z.string().max(120) }),
      handler: async ({ params, req }) => {
        const post = await Post.findOne({ slug: params.slug.toLowerCase(), ...(isPreview(req) ? {} : { status: 'PUBLISHED' }) }).lean();
        if (!post) throw notFound('Post');
        return post;
      },
    }),
    route({ method: 'get', path: '/testimonials', summary: 'Published testimonials', handler: () => Testimonial.find({ isPublished: true }).sort({ sortOrder: 1, createdAt: -1 }).limit(30).lean() }),
    route({ method: 'get', path: '/faqs', summary: 'Published FAQs', handler: () => Faq.find({ isPublished: true }).sort({ sortOrder: 1 }).lean() }),
    route({
      method: 'post',
      path: '/feedback',
      summary: 'Submit feedback about a stay',
      auth: 'optional',
      rateLimit: 'publicWrite',
      body: z.object({
        name: z.string().trim().min(2).max(100),
        email: z.string().trim().email().max(200).optional(),
        bookingRef: z.string().trim().toUpperCase().max(30).optional(),
        rating: z.number().int().min(1).max(5),
        message: z.string().trim().min(10).max(3000),
      }),
      status: 201,
      handler: async ({ body, actor }) => {
        const fb = await Feedback.create({ ...body, userId: actor?.userId });
        return { _id: fb._id, status: fb.status };
      },
    }),
    route({
      method: 'post',
      path: '/enquiries',
      summary: 'Contact form',
      rateLimit: 'publicWrite',
      body: z.object({
        name: z.string().trim().min(2).max(100),
        email: z.string().trim().email().max(200),
        phone: z.string().trim().max(20).optional(),
        subject: z.string().trim().max(200).optional(),
        message: z.string().trim().min(10).max(5000),
      }),
      status: 201,
      handler: async ({ body }) => {
        const enquiry = await Enquiry.create(body);
        await notifyStaff('ENQUIRY_RECEIVED', `New enquiry from ${body.name}`, `${body.name} (${body.email}${body.phone ? `, ${body.phone}` : ''}) wrote: ${body.message.slice(0, 500)}`, `enquiry:${enquiry._id}`);
        return { _id: enquiry._id, status: enquiry.status };
      },
    }),
  ],
});
