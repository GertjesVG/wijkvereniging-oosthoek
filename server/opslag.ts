// Bestandsopslag voor kleurplaten, jaarafbeeldingen en nieuwsbriefafbeeldingen: Cloudflare Workers KV, binding MEDIA.
// Waarom KV en niet R2 of D1 (besluit 28-11-2026, zie het projectdossier):
// - R2 is in het account niet geactiveerd (fout 10042) en is na het schrappen van de fotoalbums niet meer nodig.
// - D1 geeft een BLOB terug als gewone JavaScript-lijst getallen (Array.from): voor een afbeelding van 1 MB kost dat
//   meer rekentijd dan de 10 ms per verzoek van het gratis plan.
// - KV bewaart bytes zoals ze zijn en levert ze als stroom: geen rekentijd. Gratis: 1 GB opslag, 100.000 keer lezen en
//   1.000 keer schrijven per dag, hoogstens 25 MiB per bestand; daarboven faalt de bewerking (geen kosten).
// Sleutels zijn per versie uniek (een nieuwe upload = een nieuwe sleutel), dus de vertraagde verspreiding van KV
// (tot een minuut) speelt geen rol: een sleutel wordt nooit overschreven.
// Zonder binding (KV nog niet aangemaakt) geeft fileStore() null; de aanroeper meldt dan "opslag nog niet ingesteld".

export type StoreEnv = { MEDIA?: KVNamespace };

export const MAX_FILE_BYTES = 25 * 1024 * 1024;

export type StoredFile = { body: ReadableStream; size: number; contentType: string };

export interface FileStore {
  put(key: string, bytes: ArrayBuffer | Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<StoredFile | null>;
  // Alleen type en grootte (zonder de bytes te lezen); null = bestaat niet.
  head(key: string): Promise<{ size: number; contentType: string } | null>;
  delete(keys: string | string[]): Promise<void>;
}

type Meta = { type: string; size: number };

export function fileStore(env: StoreEnv): FileStore | null {
  const kv = env.MEDIA;
  if (!kv) return null;
  return {
    async put(key, bytes, contentType) {
      const size = bytes.byteLength;
      if (size > MAX_FILE_BYTES) throw new Error("Bestand groter dan 25 MiB.");
      await kv.put(key, bytes, { metadata: { type: contentType, size } satisfies Meta });
    },
    async get(key) {
      const { value, metadata } = await kv.getWithMetadata<Meta>(key, { type: "stream" });
      if (!value) return null;
      return { body: value, size: metadata?.size ?? 0, contentType: metadata?.type ?? "application/octet-stream" };
    },
    async head(key) {
      const { value, metadata } = await kv.getWithMetadata<Meta>(key, { type: "stream" });
      if (!value) return null;
      await value.cancel();
      return { size: metadata?.size ?? 0, contentType: metadata?.type ?? "application/octet-stream" };
    },
    async delete(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) await kv.delete(key);
    },
  };
}

// Antwoord met een opgeslagen bestand. Content-Length alleen als de grootte bekend is.
export function fileResponse(file: StoredFile, type: string, cache: string, download?: string) {
  return new Response(file.body, {
    headers: {
      "Content-Type": type,
      ...(file.size ? { "Content-Length": String(file.size) } : {}),
      "Cache-Control": cache,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Disposition": download ? `attachment; filename="${download}"` : "inline",
    },
  });
}
