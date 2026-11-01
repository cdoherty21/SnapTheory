// Blocks direct public access to the premium dataset. Only /api/data (premium users) can read it.
export const onRequest = () => new Response('Not found', { status: 404 });
