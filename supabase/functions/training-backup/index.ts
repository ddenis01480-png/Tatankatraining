import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { traiter } from "./traitement.mjs";

// Toute la logique est dans traitement.mjs (testee par tests/sauvegarde-controlee.test.js).
Deno.serve((req: Request) =>
  traiter(req, {
    url: Deno.env.get("SUPABASE_URL"),
    cle: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
    fetch,
  })
);
