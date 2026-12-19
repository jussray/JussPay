import {PAYOUT_HEADERS, servePayoutCheck} from './payout-route.mjs';

export default {
  async fetch(request, env) {
    try {
      const response = await servePayoutCheck(request, env.ASSETS);
      if (response) return response;
      return new Response(null, {status:404, headers:PAYOUT_HEADERS});
    } catch {
      return new Response(null, {status:503, headers:PAYOUT_HEADERS});
    }
  }
};
