import { describe, expect, it } from "vitest";
import { angleCount, cameraNameFromFile, groupAngles, nextPart, partAt, partFor } from "../film/angles";

// Last night's JV camera 3: three files with short gaps between them.
const cam = (id: string, name: string, start: string, durationS: number, nudge = 0) => ({
  id,
  name,
  recorded_start_at: start,
  duration_ms: durationS * 1000,
  nudge_ms: nudge,
});
const T = (iso: string) => Date.parse(iso);

const cameras = [
  cam("c1a", "Camera 1", "2026-12-11T00:59:53Z", 1026),
  cam("c3b", "Camera 3", "2026-12-11T01:17:04Z", 1966),
  cam("c3a", "Camera 3", "2026-12-11T00:59:53Z", 1026),
  cam("c3c", "Camera 3", "2026-12-11T01:50:10Z", 1640),
  cam("c10", "Camera 10", "2026-12-11T00:59:53Z", 60),
  cam("c2a", "Camera 2", "2026-12-11T00:59:53Z", 1026),
];

describe("camera angles", () => {
  it("names files by camera number", () => {
    expect(cameraNameFromFile("Cam1-REC_0002.MP4")).toBe("Camera 1");
    expect(cameraNameFromFile("CAM_02.mov")).toBe("Camera 2");
    expect(cameraNameFromFile("REC_0001.MP4")).toBeNull();
  });

  it("groups a camera's files in recording order, cameras by number", () => {
    const angles = groupAngles(cameras, []);
    expect(angles.map((a) => a.name)).toEqual(["Camera 1", "Camera 2", "Camera 3", "Camera 10"]);
    const three = angles[2];
    expect(three.parts.map((p) => p.camera.id)).toEqual(["c3a", "c3b", "c3c"]);
    expect(three.startAt).toBe(T("2026-12-11T00:59:53Z"));
    expect(three.endAt).toBe(T("2026-12-11T01:50:10Z") + 1640_000);
    expect(angleCount(cameras)).toBe(4);
  });

  it("picks the file recording at a moment, or the next one in a gap", () => {
    const three = groupAngles(cameras, [])[2];
    expect(partAt(three, T("2026-12-11T01:00:00Z")).camera.id).toBe("c3a");
    expect(partAt(three, T("2026-12-11T01:30:00Z")).camera.id).toBe("c3b");
    // 01:16:59–01:17:04 is between files.
    expect(partAt(three, T("2026-12-11T01:17:01Z")).camera.id).toBe("c3b");
    expect(partAt(three, T("2026-12-11T03:00:00Z")).camera.id).toBe("c3c");
    expect(nextPart(three, "c3a")?.camera.id).toBe("c3b");
    expect(nextPart(three, "c3c")).toBeNull();
  });

  it("picks the file that recorded most of a play", () => {
    const three = groupAngles(cameras, [])[2];
    // Straddles the first gap, mostly after it.
    expect(partFor(three, T("2026-12-11T01:16:57Z"), T("2026-12-11T01:17:20Z"))?.camera.id).toBe("c3b");
    expect(partFor(three, T("2026-12-11T05:00:00Z"), T("2026-12-11T05:00:20Z"))).toBeNull();
  });

  it("applies the camera's sync to every file", () => {
    const angles = groupAngles(
      [cam("a", "Camera 1", "2026-12-11T00:00:00Z", 100, 5000), cam("b", "Camera 1", "2026-12-11T00:01:40Z", 100, 5000)],
      [],
    );
    expect(angles[0].startAt).toBe(T("2026-12-11T00:00:00Z") - 5000);
    expect(angles[0].parts[1].startAt).toBe(T("2026-12-11T00:01:40Z") - 5000);
  });
});
