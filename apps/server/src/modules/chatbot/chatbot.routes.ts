import { z } from 'zod';
import { defineModule, pagination, route } from '@/core/http';
import { getBotResponse, getWelcome, initBot } from './bot-engine.service';
import { MissedQuery } from './missed-query.model';

export const chatRoutes = defineModule({
  prefix: 'chat',
  tag: 'FAQ assistant',
  description:
    'Deterministic FAQ chatbot for the guest website (no LLM). Questions fall through the FAQs (local NLP → MongoDB text search → fuzzy search), then answers built from the website’s own data; unanswered ones are logged for review.',
  routes: [
    route({
      method: 'get',
      path: '/welcome',
      summary: 'Greeting and quick-reply questions for the chat widget',
      handler: () => getWelcome(),
    }),
    route({
      method: 'post',
      path: '/ask',
      summary: 'Ask the FAQ assistant a question',
      description: '`source` says which layer answered: `nlp`, `text`, `fuzzy` (an FAQ), `site` (the website’s own data, with a `link` to the page) or `fallback` (question logged, quick replies suggested).',
      rateLimit: 'publicWrite',
      body: z.object({
        message: z.string().trim().min(1, 'Type a question').max(300, 'Please keep your question under 300 characters'),
      }),
      handler: ({ body }) => getBotResponse(body.message),
    }),
    route({
      method: 'post',
      path: '/retrain',
      summary: 'Reload FAQs and retrain the assistant',
      description: 'FAQ edits retrain automatically; use this after changing FAQs directly in the database.',
      permission: 'content:manage',
      handler: () => initBot(),
    }),
    route({
      method: 'get',
      path: '/missed-queries',
      summary: 'Questions the assistant could not answer, most asked first',
      permission: 'content:manage',
      query: z.object(pagination),
      handler: async ({ query }) => {
        const [items, total] = await Promise.all([
          MissedQuery.find()
            .sort({ count: -1, lastAsked: -1 })
            .skip((query.page - 1) * query.pageSize)
            .limit(query.pageSize)
            .lean(),
          MissedQuery.countDocuments(),
        ]);
        return { items, total, page: query.page, pageSize: query.pageSize };
      },
    }),
  ],
});
