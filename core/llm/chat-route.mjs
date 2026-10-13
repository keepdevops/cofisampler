// Copyright 2026 Coficube LLC
// SPDX-License-Identifier: Apache-2.0
/**
 * Browser → cofisample → user's LLM. In-process fetch, never spawn argv.
 */

import { chat, chatConfig } from './chat.mjs';

function sse(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export async function handleChat({ json, res, body = {} }) {
  const { url, model, apiKey, messages, stream } = body;
  try {
    chatConfig({ url, model, apiKey });
    if (!Array.isArray(messages) || !messages.length) {
      throw new Error('chat: messages is empty — send at least one user turn');
    }
  } catch (err) {
    return json(res, 400, { error: err.message });
  }
  if (stream) {
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      connection: 'keep-alive',
    });
    try {
      const out = await chat({
        url, model, apiKey, messages, stream: true,
        onDelta: (text) => sse(res, 'delta', { text }),
      });
      sse(res, 'done', { text: out.text, model: out.model });
    } catch (err) {
      sse(res, 'error', { error: err.message });
    }
    res.end();
    return;
  }
  try {
    const out = await chat({ url, model, apiKey, messages, stream: false });
    return json(res, 200, out);
  } catch (err) {
    return json(res, 400, { error: err.message });
  }
}
