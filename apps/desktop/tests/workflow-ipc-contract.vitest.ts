// @vitest-environment node

import { describe, expect, test } from "vitest"
import {
  parseDesktopValidationRequest,
  parseExcludedLabelPaths,
  parseLegacyMappingLabel,
  parseProductLinkRequest,
  parseRelativeLabelPath,
  parseWorkspaceMigrationRequest,
} from "../electron/ipc-contract.ts"

const correction = { historyNumber: "002123456789", relativePath: "소고기/한우사태400g.lafx" }

describe("workflow IPC contract", () => {
  test("excluded_label_paths_accept_only_portable_unique_relative_lafx_paths", () => {
    expect(
      parseExcludedLabelPaths(["돼지고기/갈비1kg.lafx", " 소고기/한우사태400g.lafx "]),
    ).toEqual(["돼지고기/갈비1kg.lafx", "소고기/한우사태400g.lafx"])
    expect(parseExcludedLabelPaths([])).toEqual([])
    expect(parseExcludedLabelPaths(["돼지고기/갈비1kg.lafx", "돼지고기/갈비1kg.lafx"])).toBeNull()
    expect(parseExcludedLabelPaths(["../갈비1kg.lafx"])).toBeNull()
    expect(parseExcludedLabelPaths(["C:\\Labels\\갈비1kg.lafx"])).toBeNull()
    expect(parseExcludedLabelPaths(["돼지고기/갈비1kg.txt"])).toBeNull()
    expect(parseExcludedLabelPaths("돼지고기/갈비1kg.lafx")).toBeNull()
  })

  test("product_link_requests_carry_label_identity_and_product_identity_only", () => {
    const request = {
      label: {
        partName: "통삼겹살500g(에어프라이용)(오스트리아)",
        relativePath: "돼지고기/냉장/통삼겹살500g(에어프라이용)(오스트리아).lafx",
        species: "pork",
      },
      target: { category: "돼지고기", origin: "오스트리아산", productName: "삼겹살" },
    }
    expect(parseProductLinkRequest(request)).toEqual(request)
    expect(
      parseProductLinkRequest({
        ...request,
        target: { ...request.target, historyNumber: "123" },
      }),
    ).toBeNull()
    expect(
      parseProductLinkRequest({ ...request, target: { ...request.target, sourceRow: 12 } }),
    ).toBeNull()
    expect(parseProductLinkRequest({ ...request, workspaceId: "a".repeat(32) })).toBeNull()
    expect(
      parseProductLinkRequest({
        ...request,
        label: { ...request.label, relativePath: "../통삼겹살.lafx" },
      }),
    ).toBeNull()
    expect(parseRelativeLabelPath(" 돼지고기/갈비1kg.lafx ")).toBe("돼지고기/갈비1kg.lafx")
    expect(parseRelativeLabelPath("/돼지고기/갈비1kg.lafx")).toBeNull()
    expect(parseLegacyMappingLabel({ partName: "수입 스지", species: "unknown" })).toEqual({
      partName: "수입 스지",
      species: "unknown",
    })
    expect(parseLegacyMappingLabel({ partName: "수입 스지", species: "fish" })).toBeNull()
    expect(
      parseWorkspaceMigrationRequest({ fromWorkspaceId: "a".repeat(32), mode: "relocation" }),
    ).toEqual({ fromWorkspaceId: "a".repeat(32), mode: "relocation" })
    expect(
      parseWorkspaceMigrationRequest({
        fromWorkspaceId: "a".repeat(32),
        mode: "template_revision",
      }),
    ).toEqual({ fromWorkspaceId: "a".repeat(32), mode: "template_revision" })
    expect(parseWorkspaceMigrationRequest({ fromWorkspaceId: "a".repeat(32) })).toBeNull()
    expect(
      parseWorkspaceMigrationRequest({ fromWorkspaceId: "../x", mode: "relocation" }),
    ).toBeNull()
  })

  test("exclusion_override_is_accepted_only_with_an_individual_history_correction", () => {
    expect(
      parseDesktopValidationRequest({
        exclusionOverride: true,
        historyCorrection: correction,
        labelPath: "C:\\KindMeat\\Labels\\소고기\\한우사태400g.lafx",
        mode: "individual",
      }),
    ).toEqual({
      exclusionOverride: true,
      historyCorrection: correction,
      labelPath: "C:\\KindMeat\\Labels\\소고기\\한우사태400g.lafx",
      mode: "individual",
    })
    expect(
      parseDesktopValidationRequest({
        exclusionOverride: true,
        labelPath: "C:\\KindMeat\\Labels\\소고기\\한우사태400g.lafx",
        mode: "individual",
      }),
    ).toBeNull()
    expect(
      parseDesktopValidationRequest({
        exclusionOverride: false,
        historyCorrection: correction,
        labelPath: "C:\\KindMeat\\Labels\\소고기\\한우사태400g.lafx",
        mode: "individual",
      }),
    ).toBeNull()
    expect(
      parseDesktopValidationRequest({
        excludedLabelPaths: [],
        exclusionOverride: true,
        historyCorrection: correction,
        listedLabelFolder: "C:\\KindMeat\\Labels",
        listedLabelPaths: [correction.relativePath],
        mode: "bulk",
      }),
    ).toBeNull()
  })
})
