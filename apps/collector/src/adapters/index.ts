import type { UniversityId } from "@fui-chamado/shared";
import type { Adapter } from "./common.ts";
import { ufg } from "./ufg.ts";
import { ufmg } from "./ufmg.ts";
import { ufrpe } from "./ufrpe.ts";
import { unilab } from "./unilab.ts";

export const adapters: Record<UniversityId, Adapter> = { ufmg, ufg, unilab, ufrpe };
