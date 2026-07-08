import { createMasker } from "../dist/index.js";
import { InMemoryStorage } from "../dist/storage/index.js";

async function run() {
  const masker = createMasker({
    storage: new InMemoryStorage(),
    // Fallback is only so this demo runs out of the box; real deployments
    // must set MASKING_SECRET.
    secret: process.env.MASKING_SECRET ?? "demo-only-secret-do-not-use"
  });

  const inputData = {
    customerName: "Ayşe Kaya",
    tckn: "12345678901",
    policyNo: "POL-998877"
  };

  const config = {
    fields: { 
      "customerName": "NAME",
      "tckn": "TCKN"
    }
  };

  console.log("=== 1. ORİJİNAL VERİ ===");
  console.log(inputData);

  const maskResult = await masker.mask(inputData, { config });

  console.log("\n=== 2. MASKELENMİŞ VERİ (LLM'e Gidecek) ===");
  console.log(maskResult.maskedJson);

  const unmaskResult = await masker.unmask({
    sessionId: maskResult.sessionId,
    data: maskResult.maskedJson
  });

  console.log("\n=== 3. GERİ ÇÖZÜLMÜŞ (UNMASK) VERİ ===");
  console.log(unmaskResult.unmaskedJson);
}

run().catch(console.error);
