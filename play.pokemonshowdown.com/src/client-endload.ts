import { PS } from "./client-main.ts";
import { Dex } from "./battle-dex.ts";

PS.libsLoaded.loaded();
void Dex.loadTextData().then(() => PS.updateTranslatedText());
