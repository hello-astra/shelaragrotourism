// The API, served from this site's own address so cookies stay first-party.
// Built from apps/server by the buildCommand in vercel.json. SERVERLESS must be set before it loads.
process.env.SERVERLESS = 'true';
const { default: handler } = await import('../../server/dist/vercel.js');

export default handler;
