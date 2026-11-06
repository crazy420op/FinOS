import { Money } from "@finos/domain";
const m = Money.fromPaise(11800n);
console.log("Money ok:", m.toDisplayString(), "| paise type:", typeof m.paise, "| json:", JSON.stringify(m));
