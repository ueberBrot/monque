import * as Arbitrary from "effect/Arbitrary";
import * as Schema from "effect/Schema";

const Seed = Schema.UndefinedOr(Schema.FiniteFromString.check(Schema.isInt()));
const seed = Schema.decodeSync(Seed)(process.env["ARBITRARY_SEED"]) ?? 42;

Arbitrary.configureGlobal({ check: { seed }, sample: { seed } });
