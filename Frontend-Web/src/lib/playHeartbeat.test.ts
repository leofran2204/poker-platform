import { describe, expect, it } from "vitest";
import { ApiError } from "@/api/errors";
import { HEARTBEAT_OFFLINE_NOTICE, heartbeatSitOutNotice } from "./playHeartbeat";

describe("falha ao conferir o limite de tempo", () => {
  it("falha passageira só leva ao Sit-out na terceira seguida", () => {
    for (const err of [
      new ApiError("Sem conexão", 0),
      new ApiError("Muitas requisições", 429),
      new ApiError("Fora do ar", 503),
      new SyntaxError("resposta que não é JSON"),
    ]) {
      expect(heartbeatSitOutNotice(err, 1)).toBeNull();
      expect(heartbeatSitOutNotice(err, 2)).toBeNull();
      expect(heartbeatSitOutNotice(err, 3)).toBe(HEARTBEAT_OFFLINE_NOTICE);
    }
  });

  it("recusa do servidor age na primeira vez, com o motivo", () => {
    expect(heartbeatSitOutNotice(new ApiError("Autoexclusão ativa", 403), 1)).toBe("Autoexclusão ativa");
    expect(heartbeatSitOutNotice(new ApiError("Sessão expirada", 401), 1)).toBe("Sessão expirada");
  });
});
