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
    id: 123,
    // Dikkat: Serbest metin içinde geçen TCKN ve Telefon numarası
    // '10000000146' matematiksel olarak geçerli bir test TCKN'sidir.
    customerMessage: "Merhaba adım Ayşe Kaya. TCKN: 10000000146. Telefonum: 0555 123 45 67. Bu bilgileri güncelleyelim."
  };

  const config = {
    // fields: Doğrudan alan eşleştirmeleri
    fields: {},
    // scanTextFields: Belirtilen alanlar içindeki metni tarayıp içinden TCKN, PHONE vb. verileri bulur
    scanTextFields: {
      "customerMessage": ["TCKN", "PHONE"]
    }
  };

  console.log("=== 1. ORİJİNAL VERİ ===");
  console.log(inputData);

  const maskResult = await masker.mask(inputData, { config });

  console.log("\n=== 2. MASKELENMİŞ VERİ ===");
  console.log(maskResult.maskedJson);

  const unmaskResult = await masker.unmask({
    sessionId: maskResult.sessionId,
    data: maskResult.maskedJson
  });

  console.log("\n=== 3. GERİ ÇÖZÜLMÜŞ VERİ ===");
  console.log(unmaskResult.unmaskedJson);
}

run().catch(console.error);
