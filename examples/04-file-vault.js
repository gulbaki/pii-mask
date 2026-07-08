import { createMasker } from "../dist/index.js";
import { FileVaultStorage } from "../dist/storage/index.js";
import * as fs from "node:fs/promises";
import * as path from "node:path";

async function run() {
  const vaultPath = path.join(process.cwd(), "test-vault.enc");
  
  // Önce eski dosyayı silelim ki her çalıştırdığımızda temiz başlasın
  await fs.rm(vaultPath, { force: true });

  console.log("=== 1. İLK AŞAMA: MASKELEME VE DOSYAYA KAYDETME ===");
  // Maskeleme yapan birinci sistem
  // Fallback is only so this demo runs out of the box; real deployments
  // must set MASKING_SECRET.
  const demoSecret = process.env.MASKING_SECRET ?? "demo-only-secret-do-not-use";
  const masker1 = createMasker({
    storage: new FileVaultStorage({
      path: vaultPath,
      secret: demoSecret
    }),
    secret: demoSecret
  });

  const inputData = { customerName: "Ayşe Kaya", tckn: "12345678901" };
  const config = { fields: { "customerName": "NAME", "tckn": "TCKN" } };

  const maskResult = await masker1.mask(inputData, { config });
  console.log("Maskelenmiş Veri:", maskResult.maskedJson);
  console.log("Vault dosyası oluşturuldu:", vaultPath);

  // ... arada LLM işlem yaptı ...
  console.log("\n=== 2. İKİNCİ AŞAMA: LLM YANITINI UNMASK ETME ===");
  // Tamamen farklı bir süreç/sistem dosyayı okuyarak unmask yapabilir
  const masker2 = createMasker({
    storage: new FileVaultStorage({
      path: vaultPath,
      secret: demoSecret
    }),
    secret: demoSecret
  });

  const unmaskResult = await masker2.unmask({
    sessionId: maskResult.sessionId,
    data: maskResult.maskedJson // LLM'den gelen cevap
  });

  console.log("Geri Çözülmüş Veri:", unmaskResult.unmaskedJson);
}

run().catch(console.error);
