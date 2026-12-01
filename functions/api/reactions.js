const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Content-Type': 'application/json'
};

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: corsHeaders });
}

export async function onRequestGet({ env }) {
  try {
    const { results } = await env.DB.prepare(
      'SELECT artwork_id, likes, loves FROM artwork_reactions'
    ).all();

    const map = {};
    for (const row of results || []) {
      map[row.artwork_id] = {
        likes: Number(row.likes || 0),
        loves: Number(row.loves || 0)
      };
    }

    return new Response(JSON.stringify({ ok: true, reactions: map }), {
      status: 200,
      headers: corsHeaders
    });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: err.message }), {
      status: 500,
      headers: corsHeaders
    });
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json();
    const { artworkId, type, action } = body;

    if (!artworkId || !['like', 'love'].includes(type) || !['add', 'remove'].includes(action)) {
      return new Response(JSON.stringify({ ok: false, error: 'Invalid payload' }), {
        status: 400,
        headers: corsHeaders
      });
    }

    const delta = action === 'add' ? 1 : -1;
    const likeDelta = type === 'like' ? delta : 0;
    const loveDelta = type === 'love' ? delta : 0;
    const initLikes = type === 'like' && action === 'add' ? 1 : 0;
    const initLoves = type === 'love' && action === 'add' ? 1 : 0;

    await env.DB.prepare(`
      INSERT INTO artwork_reactions (artwork_id, likes, loves, updated_at)
      VALUES (?1, ?2, ?3, datetime('now'))
      ON CONFLICT(artwork_id) DO UPDATE SET
        likes = MAX(0, artwork_reactions.likes + ?4),
        loves = MAX(0, artwork_reactions.loves + ?5),
        updated_at = datetime('now')
    `)
      .bind(artworkId, initLikes, initLoves, likeDelta, loveDelta)
      .run();

    const updated = await env.DB.prepare(
      'SELECT likes, loves FROM artwork_reactions WHERE artwork_id = ?1'
    )
      .bind(artworkId)
      .first();

    return new Response(
      JSON.stringify({
        ok: true,
        artworkId,
        likes: Number(updated?.likes || 0),
        loves: Number(updated?.loves || 0)
      }),
      { status: 200, headers: corsHeaders }
    );
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: err.message }), {
      status: 500,
      headers: corsHeaders
    });
  }
}
