// Gerado por tools/build_academy.py: aulas de estratégia com roteiro e narração prontos.

import m0l1Script from "../data/academy-m0l1.json";
import m0l1Timings from "./academy-m0l1.timings.json";
import m0l2Script from "../data/academy-m0l2.json";
import m0l2Timings from "./academy-m0l2.timings.json";
import m0l3Script from "../data/academy-m0l3.json";
import m0l3Timings from "./academy-m0l3.timings.json";
import m0l4Script from "../data/academy-m0l4.json";
import m0l4Timings from "./academy-m0l4.timings.json";
import m0l5Script from "../data/academy-m0l5.json";
import m0l5Timings from "./academy-m0l5.timings.json";
import m0l6Script from "../data/academy-m0l6.json";
import m0l6Timings from "./academy-m0l6.timings.json";
import m0l7Script from "../data/academy-m0l7.json";
import m0l7Timings from "./academy-m0l7.timings.json";
import m0l8Script from "../data/academy-m0l8.json";
import m0l8Timings from "./academy-m0l8.timings.json";
import m1l1Script from "../data/academy-m1l1.json";
import m1l1Timings from "./academy-m1l1.timings.json";
import m1l2Script from "../data/academy-m1l2.json";
import m1l2Timings from "./academy-m1l2.timings.json";
import m1l3Script from "../data/academy-m1l3.json";
import m1l3Timings from "./academy-m1l3.timings.json";
import m2l1Script from "../data/academy-m2l1.json";
import m2l1Timings from "./academy-m2l1.timings.json";
import m2l2Script from "../data/academy-m2l2.json";
import m2l2Timings from "./academy-m2l2.timings.json";
import m2l3Script from "../data/academy-m2l3.json";
import m2l3Timings from "./academy-m2l3.timings.json";
import m3l1Script from "../data/academy-m3l1.json";
import m3l1Timings from "./academy-m3l1.timings.json";
import m3l2Script from "../data/academy-m3l2.json";
import m3l2Timings from "./academy-m3l2.timings.json";
import m3l3Script from "../data/academy-m3l3.json";
import m3l3Timings from "./academy-m3l3.timings.json";
import m4l1Script from "../data/academy-m4l1.json";
import m4l1Timings from "./academy-m4l1.timings.json";
import m4l2Script from "../data/academy-m4l2.json";
import m4l2Timings from "./academy-m4l2.timings.json";
import m4l3Script from "../data/academy-m4l3.json";
import m4l3Timings from "./academy-m4l3.timings.json";
import m5l1Script from "../data/academy-m5l1.json";
import m5l1Timings from "./academy-m5l1.timings.json";
import m5l2Script from "../data/academy-m5l2.json";
import m5l2Timings from "./academy-m5l2.timings.json";
import m6l1Script from "../data/academy-m6l1.json";
import m6l1Timings from "./academy-m6l1.timings.json";
import m6l2Script from "../data/academy-m6l2.json";
import m6l2Timings from "./academy-m6l2.timings.json";
import m6l3Script from "../data/academy-m6l3.json";
import m6l3Timings from "./academy-m6l3.timings.json";

export const ACADEMY_LESSONS = [
  { id: "AcademyM0L1", script: m0l1Script, timings: m0l1Timings, label: "ZT ACADEMY · M0 · AULA 1" },
  { id: "AcademyM0L2", script: m0l2Script, timings: m0l2Timings, label: "ZT ACADEMY · M0 · AULA 2" },
  { id: "AcademyM0L3", script: m0l3Script, timings: m0l3Timings, label: "ZT ACADEMY · M0 · AULA 3" },
  { id: "AcademyM0L4", script: m0l4Script, timings: m0l4Timings, label: "ZT ACADEMY · M0 · AULA 4" },
  { id: "AcademyM0L5", script: m0l5Script, timings: m0l5Timings, label: "ZT ACADEMY · M0 · AULA 5" },
  { id: "AcademyM0L6", script: m0l6Script, timings: m0l6Timings, label: "ZT ACADEMY · M0 · AULA 6" },
  { id: "AcademyM0L7", script: m0l7Script, timings: m0l7Timings, label: "ZT ACADEMY · M0 · AULA 7" },
  { id: "AcademyM0L8", script: m0l8Script, timings: m0l8Timings, label: "ZT ACADEMY · M0 · AULA 8" },
  { id: "AcademyM1L1", script: m1l1Script, timings: m1l1Timings, label: "ZT ACADEMY · M1 · AULA 1" },
  { id: "AcademyM1L2", script: m1l2Script, timings: m1l2Timings, label: "ZT ACADEMY · M1 · AULA 2" },
  { id: "AcademyM1L3", script: m1l3Script, timings: m1l3Timings, label: "ZT ACADEMY · M1 · AULA 3" },
  { id: "AcademyM2L1", script: m2l1Script, timings: m2l1Timings, label: "ZT ACADEMY · M2 · AULA 1" },
  { id: "AcademyM2L2", script: m2l2Script, timings: m2l2Timings, label: "ZT ACADEMY · M2 · AULA 2" },
  { id: "AcademyM2L3", script: m2l3Script, timings: m2l3Timings, label: "ZT ACADEMY · M2 · AULA 3" },
  { id: "AcademyM3L1", script: m3l1Script, timings: m3l1Timings, label: "ZT ACADEMY · M3 · AULA 1" },
  { id: "AcademyM3L2", script: m3l2Script, timings: m3l2Timings, label: "ZT ACADEMY · M3 · AULA 2" },
  { id: "AcademyM3L3", script: m3l3Script, timings: m3l3Timings, label: "ZT ACADEMY · M3 · AULA 3" },
  { id: "AcademyM4L1", script: m4l1Script, timings: m4l1Timings, label: "ZT ACADEMY · M4 · AULA 1" },
  { id: "AcademyM4L2", script: m4l2Script, timings: m4l2Timings, label: "ZT ACADEMY · M4 · AULA 2" },
  { id: "AcademyM4L3", script: m4l3Script, timings: m4l3Timings, label: "ZT ACADEMY · M4 · AULA 3" },
  { id: "AcademyM5L1", script: m5l1Script, timings: m5l1Timings, label: "ZT ACADEMY · M5 · AULA 1" },
  { id: "AcademyM5L2", script: m5l2Script, timings: m5l2Timings, label: "ZT ACADEMY · M5 · AULA 2" },
  { id: "AcademyM6L1", script: m6l1Script, timings: m6l1Timings, label: "ZT ACADEMY · M6 · AULA 1" },
  { id: "AcademyM6L2", script: m6l2Script, timings: m6l2Timings, label: "ZT ACADEMY · M6 · AULA 2" },
  { id: "AcademyM6L3", script: m6l3Script, timings: m6l3Timings, label: "ZT ACADEMY · M6 · AULA 3" },
];
