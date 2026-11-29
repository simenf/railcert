import { describe, expect, it } from "vitest";
import { checkDetection, checkEnergy, checkGauging, checkProtection, evaluate, type Section } from "../src/compat";

const sec = (o: Partial<Section>): Section => ({
  id: "s", label: "s", country: "BEL", im: "", length_km: 1, op_start: "", op_end: "", gauges: ["1435"], gaugings: ["GC"],
  energy: ["AC 25kV-50Hz"], tds: ["track circuit"], etcs: [], cpw: [], max_speed: 160, ...o,
});

describe("compat", () => {
  it("lets smaller gauging profiles run on larger lines, not the reverse", () => {
    expect(checkGauging({ gaugingProfile: ["G1"] }, sec({ gaugings: ["GC"] }))).toBe("ok");
    expect(checkGauging({ gaugingProfile: ["GC"] }, sec({ gaugings: ["G1"] }))).toBe("fail");
    expect(checkGauging({ gaugingProfile: ["Other (specify)"] }, sec({}))).toBe("unknown");
    expect(checkGauging({ gaugingProfile: ["G1"] }, sec({ gaugings: ["BE2"] }))).toBe("unknown"); // national profile
  });
  it("handles autonomous, hauled and non-electrified cases", () => {
    expect(checkEnergy({ energySupplySystem: ["AC 25kV-50Hz"] }, sec({ energy: ["Not electrified"] }))).toBe("fail");
    expect(checkEnergy({ energySupplySystem: ["Autonomous"] }, sec({ energy: ["Not electrified"] }))).toBe("ok");
    expect(checkEnergy({ energySupplySystem: ["None (for hauled passenger vehicles and special vehicles)"] }, sec({}))).toBe("na");
  });
  it("matches ETCS levels and legacy systems by token", () => {
    expect(checkProtection({ etcsEquipmentOnBoardLevel: ["Level 2"] }, sec({ etcs: ["1"] }))).toBe("ok");
    expect(checkProtection({ protectionLegacySystem: ["Indusi/PZB"] }, sec({ cpw: ["PZB 90"] }))).toBe("ok");
    expect(checkProtection({ protectionLegacySystem: ["KVB"] }, sec({ cpw: ["PZB 90"] }))).toBe("fail");
    expect(checkProtection({ protectionLegacySystem: ["TBL"] }, sec({ cpw: ["TBL1+"] }))).toBe("ok");
  });
  it("treats RINF wheel detectors as axle counters", () => {
    expect(checkDetection({ trainDetectionSystemType: ["axle counters"] }, sec({ tds: ["wheel detector"] }))).toBe("ok");
    expect(checkDetection({ trainDetectionSystemType: ["axle counters"] }, sec({ tds: ["track circuit"] }))).toBe("fail");
  });
  it("is fail if any criterion fails, ok only if all pass", () => {
    const v = { wheelSetGaugeTransformationMethod: ["1435mm"], gaugingProfile: ["G1"], energySupplySystem: ["AC 25kV-50Hz"],
      trainDetectionSystemType: ["track circuit"], protectionLegacySystem: ["TBL1+"] };
    expect(evaluate(v, sec({ cpw: ["TBL1+"] })).overall).toBe("ok");
    expect(evaluate(v, sec({ cpw: ["TBL1+"], gauges: ["1668"] })).overall).toBe("fail");
    expect(evaluate(v, sec({ cpw: [] })).overall).toBe("unknown");
  });
});
