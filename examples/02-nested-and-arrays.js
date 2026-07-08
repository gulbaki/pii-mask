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
    claim: {
      policyNo: "POL-998877",
      customer: {
        name: "Ayşe Kaya",
        phone: "5551234567"
      }
    },
    documents: [
      { id: 1, invoiceNo: "INV-100", amount: 1500 },
      { id: 2, invoiceNo: "INV-101", amount: 2000 }
    ]
  };

  const config = {
    fields: { 
      "claim.customer.name": "NAME",
      "claim.customer.phone": "PHONE",
      "documents[].invoiceNo": "INVOICE_NO"
    }
  };

  console.log("=== 1. ORİJİNAL VERİ ===");
  console.log(JSON.stringify(inputData, null, 2));

  const maskResult = await masker.mask(inputData, { config });

  console.log("\n=== 2. MASKELENMİŞ VERİ ===");
  console.log(JSON.stringify(maskResult.maskedJson, null, 2));

  const unmaskResult = await masker.unmask({
    sessionId: maskResult.sessionId,
    data: maskResult.maskedJson
  });

  console.log("\n=== 3. GERİ ÇÖZÜLMÜŞ VERİ ===");
  console.log(JSON.stringify(unmaskResult.unmaskedJson, null, 2));
}

run().catch(console.error);
