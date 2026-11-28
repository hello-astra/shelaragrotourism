/**
 * Applies the website FAQs with their FAQ assistant training data (intent, utterances,
 * keywords, quick-reply flag) to an existing database, leaving everything else alone.
 * Safe to run repeatedly.
 *
 *   npm run seed:chatbot                     # add missing FAQs, train existing ones
 *   npm run seed:chatbot -- --reset-missed   # also clear the missed-question log
 *
 * Existing FAQs (matched by intent, else by question) keep their question, answer, order
 * and visibility, which staff may have edited; only the assistant fields are updated.
 */
import { logger } from '@/core/logger';
import { connectMongo, disconnectMongo } from '@/db/mongo';
import { MissedQuery } from '@/modules/chatbot/missed-query.model';
import { Faq } from '@/modules/content/content.models';
import { FAQS } from './data';

async function main() {
  await connectMongo();
  // The text index (layer 2) and the unique intent index, in case the API has not started since upgrading.
  await Faq.createIndexes();
  await MissedQuery.createIndexes();

  const last = await Faq.findOne({}, { sortOrder: 1 }).sort({ sortOrder: -1 }).lean();
  let nextSortOrder = (last?.sortOrder ?? -1) + 1;
  let created = 0;
  let updated = 0;

  for (const { intent, utterances, keywords, isQuickReply, ...content } of FAQS) {
    const existing = (await Faq.findOne({ intent })) ?? (await Faq.findOne({ question: content.question }));
    if (existing) {
      existing.set({ intent, utterances, keywords, isQuickReply });
      await existing.save();
      updated++;
    } else {
      await Faq.create({ ...content, intent, utterances, keywords, isQuickReply, sortOrder: nextSortOrder++, isPublished: true });
      created++;
    }
  }

  let cleared = 0;
  if (process.argv.includes('--reset-missed')) cleared = (await MissedQuery.deleteMany({})).deletedCount;

  const total = await Faq.countDocuments({ isPublished: true });
  logger.info({ created, updated, cleared }, 'faq assistant seed complete');
  // eslint-disable-next-line no-console
  console.log(`
FAQ assistant seed complete: ${created} added, ${updated} updated, ${total} published FAQs${cleared ? `, ${cleared} missed questions cleared` : ''}.

A running API retrains within a minute; to retrain now, restart it or call
POST /api/v1/chat/retrain with a staff token.
`);
  await disconnectMongo();
  process.exit(0);
}

main().catch(async (err) => {
  logger.fatal({ err }, 'faq assistant seed failed');
  // eslint-disable-next-line no-console
  console.error(err);
  await disconnectMongo().catch(() => undefined);
  process.exit(1);
});
