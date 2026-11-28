// Openbaar: het gepubliceerde routeplan van een evenementjaar (GET /api/route?jaar=2027), of plan null. Nooit een
// gereden route: die blijft in het beheer (server/routes.ts).
import type { Env } from "../../server/basis.ts";
import { publicRoutePlan } from "../../server/routes.ts";

export const onRequestGet: PagesFunction<Env> = ({ request, env }) => publicRoutePlan(request, env);
