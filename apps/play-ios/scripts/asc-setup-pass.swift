#!/usr/bin/env swift
// Creates or updates Pounce Pass in-app purchases, subscription group, pricing, Family Sharing,
// worldwide availability, and tester offer codes in App Store Connect. Safe to re-run (idempotent).
//
//   scripts/asc-setup-pass.swift --dry-run
//   scripts/asc-setup-pass.swift
//   scripts/asc-setup-pass.swift --offer-code POUNCEFRIEND
//
// Auth: ASC_KEY_ID, ASC_ISSUER_ID and ASC_KEY_PATH (same as distribute.swift).
// CI: Actions -> iOS -> Run workflow with setup_pass_products=true.
import CryptoKit
import Foundation

setvbuf(stdout, nil, _IOLBF, 0)

let bundleID = "com.conleychaos.play"
let groupRefName = "Pounce Pass"
let yearlyProductID = "com.conleychaos.play.pass.yearly"
let monthlyProductID = "com.conleychaos.play.pass.monthly"
let lifetimeProductID = "com.conleychaos.play.pass.lifetime"

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data("error: \(message)\n".utf8))
  exit(1)
}

func usage() -> Never {
  FileHandle.standardError.write(Data("usage: scripts/asc-setup-pass.swift [--dry-run] [--offer-code CODE]\n".utf8))
  exit(64)
}

// MARK: Arguments

var dryRun = false
var customOfferCode: String?
var args = CommandLine.arguments.dropFirst().makeIterator()
while let arg = args.next() {
  switch arg {
  case "--dry-run":
    dryRun = true
  case "--offer-code":
    guard let next = args.next() else { usage() }
    let trimmed = next.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
    if !trimmed.isEmpty { customOfferCode = trimmed }
  case "-h", "--help":
    print("""
      scripts/asc-setup-pass.swift [--dry-run] [--offer-code CODE]
      Creates the Pounce Pass subscription group, Monthly ($3.99), Yearly ($39.99),
      Lifetime ($79.99) with Family Sharing ON, worldwide availability, and a Tester Free Year
      offer code on Yearly. Safe to run repeatedly.
      """)
    exit(0)
  default:
    usage()
  }
}

// MARK: App Store Connect client

struct Credentials {
  let keyID: String
  let issuerID: String
  let key: P256.Signing.PrivateKey
}

func loadCredentials() -> Credentials? {
  let env = ProcessInfo.processInfo.environment
  let id = env["ASC_KEY_ID"] ?? "", issuer = env["ASC_ISSUER_ID"] ?? "", path = env["ASC_KEY_PATH"] ?? ""
  if id.isEmpty && issuer.isEmpty && path.isEmpty { return nil }
  guard !id.isEmpty, !issuer.isEmpty, !path.isEmpty else {
    fail("set ASC_KEY_ID, ASC_ISSUER_ID and ASC_KEY_PATH together")
  }
  guard let pem = try? String(contentsOfFile: path, encoding: .utf8) else { fail("can't read ASC_KEY_PATH") }
  guard let key = try? P256.Signing.PrivateKey(pemRepresentation: pem) else {
    fail("ASC_KEY_PATH is not an App Store Connect API key (.p8, P-256)")
  }
  return Credentials(keyID: id, issuerID: issuer, key: key)
}

func base64URL(_ data: Data) -> String {
  data.base64EncodedString()
    .replacingOccurrences(of: "+", with: "-")
    .replacingOccurrences(of: "/", with: "_")
    .replacingOccurrences(of: "=", with: "")
}

typealias JSON = [String: Any]

struct APIError: Error, CustomStringConvertible {
  let status: Int
  let description: String
}

final class ASC {
  let credentials: Credentials
  private var token = ""
  private var tokenExpiry = Date.distantPast

  init(_ credentials: Credentials) {
    self.credentials = credentials
  }

  private func bearer(forceRefresh: Bool = false) throws -> String {
    let now = Date()
    if !forceRefresh, now < tokenExpiry.addingTimeInterval(-60) { return token }
    let expiry = now.addingTimeInterval(15 * 60)
    let header: JSON = ["alg": "ES256", "kid": credentials.keyID, "typ": "JWT"]
    let claims: JSON = [
      "iss": credentials.issuerID, "aud": "appstoreconnect-v1",
      "iat": Int(now.timeIntervalSince1970) - 30, "exp": Int(expiry.timeIntervalSince1970),
    ]
    let input = try base64URL(JSONSerialization.data(withJSONObject: header)) + "."
      + base64URL(JSONSerialization.data(withJSONObject: claims))
    let signature = try credentials.key.signature(for: Data(input.utf8))
    token = input + "." + base64URL(signature.rawRepresentation)
    tokenExpiry = expiry
    return token
  }

  func send(_ method: String, _ pathOrURL: String, query: [String: String] = [:], body: JSON? = nil) async throws -> JSON {
    let url: URL
    if pathOrURL.hasPrefix("https://") {
      url = URL(string: pathOrURL)!
    } else {
      var components = URLComponents(string: "https://api.appstoreconnect.apple.com" + pathOrURL)!
      if !query.isEmpty {
        components.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }
      }
      url = components.url!
    }
    for attempt in 1...2 {
      var request = URLRequest(url: url)
      request.httpMethod = method
      request.setValue("Bearer \(try bearer(forceRefresh: attempt > 1))", forHTTPHeaderField: "Authorization")
      if let body {
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
      }
      let (data, response) = try await URLSession.shared.data(for: request)
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      let json = (try? JSONSerialization.jsonObject(with: data)) as? JSON ?? [:]
      if status == 401 && attempt == 1 {
        try? await Task.sleep(for: .seconds(2))
        continue
      }
      guard (200..<300).contains(status) else {
        let details = (json["errors"] as? [JSON] ?? []).map { "\($0["title"] ?? ""): \($0["detail"] ?? "")" }
        throw APIError(status: status, description: "\(method) \(pathOrURL) returned \(status). \(details.joined(separator: " "))")
      }
      return json
    }
    fatalError("unreachable")
  }

  func getAll(_ path: String, query: [String: String] = [:]) async throws -> [JSON] {
    var items: [JSON] = []
    var next: String? = path
    var first = true
    while let url = next {
      let page = try await send("GET", url, query: first ? query : [:])
      first = false
      items.append(contentsOf: list(page))
      next = (page["links"] as? JSON)?["next"] as? String
    }
    return items
  }
}

func list(_ json: JSON) -> [JSON] { json["data"] as? [JSON] ?? [] }
func attributes(_ resource: JSON) -> JSON { resource["attributes"] as? JSON ?? [:] }
func id(_ resource: JSON) -> String { resource["id"] as? String ?? "" }

// MARK: Setup helpers

struct SubSpec {
  let productID: String
  let referenceName: String
  let displayName: String
  let description: String
  let period: String
  let groupLevel: Int
  let usdPrice: String
}

let subSpecs: [SubSpec] = [
  SubSpec(
    productID: yearlyProductID,
    referenceName: "Pounce Pass Yearly",
    displayName: "Pounce Pass Yearly",
    description: "All games and the Daily Dish for your whole family.",
    period: "ONE_YEAR",
    groupLevel: 1,
    usdPrice: "39.99"
  ),
  SubSpec(
    productID: monthlyProductID,
    referenceName: "Pounce Pass Monthly",
    displayName: "Pounce Pass Monthly",
    description: "All games and the Daily Dish for your whole family.",
    period: "ONE_MONTH",
    groupLevel: 2,
    usdPrice: "3.99"
  ),
]

func findPricePointID(asc: ASC, path: String, targetPrice: String) async throws -> String {
  let points = try await asc.getAll(path, query: ["filter[territory]": "USA", "limit": "200"])
  guard let match = points.first(where: { (attributes($0)["customerPrice"] as? String) == targetPrice }) else {
    fail("could not find USA price point $\(targetPrice) at \(path) (checked \(points.count) points)")
  }
  return id(match)
}

func ensureSubscription(_ spec: SubSpec, groupID: String, territories: [String], asc: ASC, dryRun: Bool) async throws -> String {
  let existing = try await asc.getAll("/v1/subscriptionGroups/\(groupID)/subscriptions", query: ["limit": "200"])
  let subID: String
  if let found = existing.first(where: { (attributes($0)["productId"] as? String) == spec.productID }) {
    subID = id(found)
    print("subscription \(spec.productID) exists (\(subID))")
    if (attributes(found)["familySharable"] as? Bool) != true {
      if dryRun {
        print("  would enable familySharable on \(spec.productID)")
      } else {
        _ = try await asc.send("PATCH", "/v1/subscriptions/\(subID)", body: [
          "data": [
            "type": "subscriptions",
            "id": subID,
            "attributes": ["familySharable": true],
          ],
        ])
        print("  enabled familySharable on \(spec.productID)")
      }
    }
  } else if dryRun {
    print("would create subscription \(spec.productID) (\(spec.period), $\(spec.usdPrice), familySharable=true)")
    return "dry-sub-\(spec.productID)"
  } else {
    let created = try await asc.send("POST", "/v1/subscriptions", body: [
      "data": [
        "type": "subscriptions",
        "attributes": [
          "name": spec.referenceName,
          "productId": spec.productID,
          "subscriptionPeriod": spec.period,
          "groupLevel": spec.groupLevel,
          "familySharable": true,
          "reviewNote": "Full access to all Pounce games and the Daily Dish, shared via Apple Family Sharing.",
        ],
        "relationships": [
          "group": ["data": ["type": "subscriptionGroups", "id": groupID]],
        ],
      ],
    ])
    subID = id(created["data"] as? JSON ?? [:])
    print("created subscription \(spec.productID) (\(subID))")
  }

  // Localization (en-US)
  let locs = try await asc.getAll("/v1/subscriptions/\(subID)/subscriptionLocalizations", query: ["limit": "200"])
  if !locs.contains(where: { (attributes($0)["locale"] as? String) == "en-US" }) {
    if dryRun {
      print("  would add en-US localization for \(spec.productID)")
    } else {
      _ = try await asc.send("POST", "/v1/subscriptionLocalizations", body: [
        "data": [
          "type": "subscriptionLocalizations",
          "attributes": [
            "name": spec.displayName,
            "description": spec.description,
            "locale": "en-US",
          ],
          "relationships": [
            "subscription": ["data": ["type": "subscriptions", "id": subID]],
          ],
        ],
      ])
      print("  added en-US localization for \(spec.productID)")
    }
  } else {
    print("  en-US localization already set for \(spec.productID)")
  }

  // Availability (all territories + future territories)
  var hasAvailability = false
  do {
    _ = try await asc.send("GET", "/v1/subscriptions/\(subID)/subscriptionAvailability")
    hasAvailability = true
    print("  availability already configured for \(spec.productID)")
  } catch let err as APIError where err.status == 404 {
    hasAvailability = false
  }
  if !hasAvailability {
    if dryRun {
      print("  would set worldwide availability (\(territories.count) territories) for \(spec.productID)")
    } else {
      _ = try await asc.send("POST", "/v1/subscriptionAvailabilities", body: [
        "data": [
          "type": "subscriptionAvailabilities",
          "attributes": ["availableInNewTerritories": true],
          "relationships": [
            "subscription": ["data": ["type": "subscriptions", "id": subID]],
            "availableTerritories": ["data": territories.map { ["type": "territories", "id": $0] }],
          ],
        ],
      ])
      print("  set worldwide availability (\(territories.count) territories) for \(spec.productID)")
    }
  }

  // Pricing (USA base + equalized territories)
  let existingPrices = try await asc.getAll("/v1/subscriptions/\(subID)/prices", query: ["limit": "5"])
  if !existingPrices.isEmpty {
    print("  prices already configured for \(spec.productID)")
  } else if dryRun {
    print("  would set USA $\(spec.usdPrice) + equalized prices for \(spec.productID)")
  } else {
    let usaPointID = try await findPricePointID(asc: asc, path: "/v1/subscriptions/\(subID)/pricePoints", targetPrice: spec.usdPrice)
    let equalizations = try await asc.getAll("/v1/subscriptionPricePoints/\(usaPointID)/equalizations", query: ["limit": "200"])
    let allPointIDs = [usaPointID] + equalizations.map(id)
    var setCount = 0
    for pointID in allPointIDs {
      do {
        _ = try await asc.send("POST", "/v1/subscriptionPrices", body: [
          "data": [
            "type": "subscriptionPrices",
            "attributes": ["preserveCurrentPrice": false],
            "relationships": [
              "subscription": ["data": ["type": "subscriptions", "id": subID]],
              "subscriptionPricePoint": ["data": ["type": "subscriptionPricePoints", "id": pointID]],
            ],
          ],
        ])
        setCount += 1
      } catch let err as APIError where err.status == 409 {
        // Territory price already exists.
      }
    }
    print("  set $\(spec.usdPrice) USD + equalized prices across \(setCount) territories for \(spec.productID)")
  }

  return subID
}

func ensureLifetimeIAP(appID: String, territories: [String], asc: ASC, dryRun: Bool) async throws {
  let existing = try await asc.getAll("/v1/apps/\(appID)/inAppPurchasesV2", query: ["limit": "200"])
  let iapID: String
  if let found = existing.first(where: { (attributes($0)["productId"] as? String) == lifetimeProductID }) {
    iapID = id(found)
    print("in-app purchase \(lifetimeProductID) exists (\(iapID))")
    if (attributes(found)["familySharable"] as? Bool) != true {
      if dryRun {
        print("  would enable familySharable on \(lifetimeProductID)")
      } else {
        _ = try await asc.send("PATCH", "/v2/inAppPurchases/\(iapID)", body: [
          "data": [
            "type": "inAppPurchases",
            "id": iapID,
            "attributes": ["familySharable": true],
          ],
        ])
        print("  enabled familySharable on \(lifetimeProductID)")
      }
    }
  } else if dryRun {
    print("would create non-consumable \(lifetimeProductID) ($79.99, familySharable=true)")
    return
  } else {
    let created = try await asc.send("POST", "/v2/inAppPurchases", body: [
      "data": [
        "type": "inAppPurchases",
        "attributes": [
          "name": "Pounce Pass Lifetime",
          "productId": lifetimeProductID,
          "inAppPurchaseType": "NON_CONSUMABLE",
          "familySharable": true,
          "reviewNote": "One-time lifetime unlock for all Pounce games and the Daily Dish, shared via Apple Family Sharing.",
        ],
        "relationships": [
          "app": ["data": ["type": "apps", "id": appID]],
        ],
      ],
    ])
    iapID = id(created["data"] as? JSON ?? [:])
    print("created non-consumable \(lifetimeProductID) (\(iapID))")
  }

  // Localization (en-US)
  let locs = try await asc.getAll("/v2/inAppPurchases/\(iapID)/inAppPurchaseLocalizations", query: ["limit": "200"])
  if !locs.contains(where: { (attributes($0)["locale"] as? String) == "en-US" }) {
    if dryRun {
      print("  would add en-US localization for \(lifetimeProductID)")
    } else {
      _ = try await asc.send("POST", "/v1/inAppPurchaseLocalizations", body: [
        "data": [
          "type": "inAppPurchaseLocalizations",
          "attributes": [
            "name": "Pounce Pass Lifetime",
            "description": "One-time unlock for every game and the Daily Dish.",
            "locale": "en-US",
          ],
          "relationships": [
            "inAppPurchaseV2": ["data": ["type": "inAppPurchases", "id": iapID]],
          ],
        ],
      ])
      print("  added en-US localization for \(lifetimeProductID)")
    }
  } else {
    print("  en-US localization already set for \(lifetimeProductID)")
  }

  // Availability
  var hasAvailability = false
  do {
    _ = try await asc.send("GET", "/v2/inAppPurchases/\(iapID)/inAppPurchaseAvailability")
    hasAvailability = true
    print("  availability already configured for \(lifetimeProductID)")
  } catch let err as APIError where err.status == 404 {
    hasAvailability = false
  }
  if !hasAvailability {
    if dryRun {
      print("  would set worldwide availability for \(lifetimeProductID)")
    } else {
      _ = try await asc.send("POST", "/v1/inAppPurchaseAvailabilities", body: [
        "data": [
          "type": "inAppPurchaseAvailabilities",
          "attributes": ["availableInNewTerritories": true],
          "relationships": [
            "inAppPurchase": ["data": ["type": "inAppPurchases", "id": iapID]],
            "availableTerritories": ["data": territories.map { ["type": "territories", "id": $0] }],
          ],
        ],
      ])
      print("  set worldwide availability (\(territories.count) territories) for \(lifetimeProductID)")
    }
  }

  // Price Schedule ($79.99 USD base -> automatic global equalization)
  var hasPrice = false
  do {
    _ = try await asc.send("GET", "/v2/inAppPurchases/\(iapID)/iapPriceSchedule")
    hasPrice = true
    print("  price schedule already configured for \(lifetimeProductID)")
  } catch let err as APIError where err.status == 404 {
    hasPrice = false
  }
  if !hasPrice {
    if dryRun {
      print("  would set $79.99 USD base price schedule for \(lifetimeProductID)")
    } else {
      let usaPointID = try await findPricePointID(asc: asc, path: "/v2/inAppPurchases/\(iapID)/pricePoints", targetPrice: "79.99")
      let tempID = "${price1}"
      _ = try await asc.send("POST", "/v1/inAppPurchasePriceSchedules", body: [
        "data": [
          "type": "inAppPurchasePriceSchedules",
          "relationships": [
            "inAppPurchase": ["data": ["type": "inAppPurchases", "id": iapID]],
            "baseTerritory": ["data": ["type": "territories", "id": "USA"]],
            "manualPrices": ["data": [["type": "inAppPurchasePrices", "id": tempID]]],
          ],
        ],
        "included": [
          [
            "type": "inAppPurchasePrices",
            "id": tempID,
            "attributes": ["startDate": NSNull()],
            "relationships": [
              "inAppPurchaseV2": ["data": ["type": "inAppPurchases", "id": iapID]],
              "inAppPurchasePricePoint": ["data": ["type": "inAppPurchasePricePoints", "id": usaPointID]],
            ],
          ],
        ],
      ])
      print("  set $79.99 USD base price schedule for \(lifetimeProductID)")
    }
  }
}

func ensureTesterOfferCode(yearlySubID: String, territories: [String], asc: ASC, dryRun: Bool, customOfferCode: String?) async throws {
  let offerName = "Tester Free Year"
  let existing = try await asc.getAll("/v1/subscriptions/\(yearlySubID)/offerCodes", query: ["limit": "200"])
  let offerID: String
  if let found = existing.first(where: { (attributes($0)["name"] as? String) == offerName }) {
    offerID = id(found)
    print("offer code '\(offerName)' already exists (\(offerID))")
  } else if dryRun {
    print("would create '\(offerName)' (ONE_YEAR FREE_TRIAL) on \(yearlyProductID)")
    return
  } else {
    let priceRefs: [JSON] = territories.enumerated().map { idx, _ in
      ["type": "subscriptionOfferCodePrices", "id": "${ocp\(idx)}"]
    }
    let priceIncluded: [JSON] = territories.enumerated().map { idx, territory in
      [
        "type": "subscriptionOfferCodePrices",
        "id": "${ocp\(idx)}",
        "relationships": [
          "territory": ["data": ["type": "territories", "id": territory]],
        ],
      ]
    }
    let created = try await asc.send("POST", "/v1/subscriptionOfferCodes", body: [
      "data": [
        "type": "subscriptionOfferCodes",
        "attributes": [
          "name": offerName,
          "customerEligibilities": ["NEW", "EXISTING", "EXPIRED"],
          "offerEligibility": "STACK_WITH_INTRO_OFFERS",
          "duration": "ONE_YEAR",
          "offerMode": "FREE_TRIAL",
          "numberOfPeriods": 1,
        ],
        "relationships": [
          "subscription": ["data": ["type": "subscriptions", "id": yearlySubID]],
          "prices": ["data": priceRefs],
        ],
      ],
      "included": priceIncluded,
    ])
    offerID = id(created["data"] as? JSON ?? [:])
    print("created offer code '\(offerName)' (\(offerID))")
  }

  let expiryDate: String = {
    let future = Calendar(identifier: .gregorian).date(byAdding: .month, value: 6, to: Date())!
    let f = DateFormatter()
    f.calendar = Calendar(identifier: .gregorian)
    f.timeZone = TimeZone(secondsFromGMT: 0)
    f.dateFormat = "yyyy-MM-dd"
    return f.string(from: future)
  }()

  if let code = customOfferCode {
    let existingCustom = try await asc.getAll("/v1/subscriptionOfferCodes/\(offerID)/customCodes", query: ["limit": "200"])
    if existingCustom.contains(where: { (attributes($0)["customCode"] as? String)?.uppercased() == code }) {
      print("  custom offer code \(code) already exists")
    } else if dryRun {
      print("  would create custom offer code \(code) (100 redemptions, expires \(expiryDate))")
    } else {
      _ = try await asc.send("POST", "/v1/subscriptionOfferCodeCustomCodes", body: [
        "data": [
          "type": "subscriptionOfferCodeCustomCodes",
          "attributes": [
            "customCode": code,
            "numberOfCodes": 100,
            "expirationDate": expiryDate,
          ],
          "relationships": [
            "offerCode": ["data": ["type": "subscriptionOfferCodes", "id": offerID]],
          ],
        ],
      ])
      print("  created custom offer code \(code) (100 redemptions, expires \(expiryDate))")
    }
  } else {
    let existingBatches = try await asc.getAll("/v1/subscriptionOfferCodes/\(offerID)/oneTimeUseCodes", query: ["limit": "200"])
    if !existingBatches.isEmpty {
      print("  one-time-use code batch already exists (\(existingBatches.count) batch(es))")
    } else if dryRun {
      print("  would generate 25 one-time-use codes (expires \(expiryDate))")
    } else {
      let batch = try await asc.send("POST", "/v1/subscriptionOfferCodeOneTimeUseCodes", body: [
        "data": [
          "type": "subscriptionOfferCodeOneTimeUseCodes",
          "attributes": [
            "numberOfCodes": 25,
            "expirationDate": expiryDate,
          ],
          "relationships": [
            "offerCode": ["data": ["type": "subscriptionOfferCodes", "id": offerID]],
          ],
        ],
      ])
      let batchID = id(batch["data"] as? JSON ?? [:])
      print("  generated 25 one-time-use tester codes (batch \(batchID), expires \(expiryDate))")
    }
  }
}

// MARK: Main

if dryRun { print("dry run: reads App Store Connect, makes no writes") }
guard let credentials = loadCredentials() else {
  guard dryRun else { fail("set ASC_KEY_ID, ASC_ISSUER_ID and ASC_KEY_PATH") }
  print("""
    no ASC credentials set; plan:
      1. Find app \(bundleID) and list all App Store territories
      2. Ensure Subscription Group '\(groupRefName)' + en-US localization
      3. Ensure \(yearlyProductID) ($39.99/yr) & \(monthlyProductID) ($3.99/mo), familySharable=true, worldwide
      4. Ensure \(lifetimeProductID) ($79.99 non-consumable), familySharable=true, worldwide
      5. Ensure 'Tester Free Year' Offer Code on Yearly (\(customOfferCode.map { "custom code \($0)" } ?? "25 one-time-use codes"))
    dry run complete
    """)
  exit(0)
}

do {
  let asc = ASC(credentials)
  guard let app = list(try await asc.send("GET", "/v1/apps", query: ["filter[bundleId]": bundleID])).first else {
    fail("no App Store Connect app with bundle ID \(bundleID)")
  }
  let appID = id(app)
  print("app \(attributes(app)["name"] as? String ?? bundleID) (\(appID))")

  let territories = try await asc.getAll("/v1/territories", query: ["limit": "200"]).map(id)
  print("loaded \(territories.count) App Store territories")

  // 1. Subscription Group
  let groups = try await asc.getAll("/v1/apps/\(appID)/subscriptionGroups", query: ["limit": "200"])
  let groupID: String
  if let found = groups.first(where: { (attributes($0)["referenceName"] as? String) == groupRefName }) {
    groupID = id(found)
    print("subscription group '\(groupRefName)' exists (\(groupID))")
  } else if dryRun {
    print("would create subscription group '\(groupRefName)'")
    groupID = "dry-group"
  } else {
    let created = try await asc.send("POST", "/v1/subscriptionGroups", body: [
      "data": [
        "type": "subscriptionGroups",
        "attributes": ["referenceName": groupRefName],
        "relationships": ["app": ["data": ["type": "apps", "id": appID]]],
      ],
    ])
    groupID = id(created["data"] as? JSON ?? [:])
    print("created subscription group '\(groupRefName)' (\(groupID))")
  }

  if !dryRun || groupID != "dry-group" {
    let groupLocs = try await asc.getAll("/v1/subscriptionGroups/\(groupID)/subscriptionGroupLocalizations", query: ["limit": "200"])
    if !groupLocs.contains(where: { (attributes($0)["locale"] as? String) == "en-US" }) {
      if dryRun {
        print("  would add en-US localization for subscription group '\(groupRefName)'")
      } else {
        _ = try await asc.send("POST", "/v1/subscriptionGroupLocalizations", body: [
          "data": [
            "type": "subscriptionGroupLocalizations",
            "attributes": [
              "locale": "en-US",
              "name": "Pounce Pass",
              "customAppName": "Pounce",
            ],
            "relationships": [
              "subscriptionGroup": ["data": ["type": "subscriptionGroups", "id": groupID]],
            ],
          ],
        ])
        print("  added en-US localization for subscription group '\(groupRefName)'")
      }
    } else {
      print("  en-US localization already set for subscription group")
    }
  }

  // 2. Subscriptions (Yearly + Monthly)
  var yearlySubID: String?
  for spec in subSpecs {
    let subID = try await ensureSubscription(spec, groupID: groupID, territories: territories, asc: asc, dryRun: dryRun)
    if spec.productID == yearlyProductID { yearlySubID = subID }
  }

  // 3. Lifetime Non-Consumable IAP
  try await ensureLifetimeIAP(appID: appID, territories: territories, asc: asc, dryRun: dryRun)

  // 4. Tester Offer Code on Yearly
  if let yearlySubID, !yearlySubID.hasPrefix("dry-") {
    try await ensureTesterOfferCode(yearlySubID: yearlySubID, territories: territories, asc: asc, dryRun: dryRun, customOfferCode: customOfferCode)
  } else if dryRun {
    print("would ensure Tester Free Year offer code on \(yearlyProductID)")
  }

  print("Pounce Pass App Store Connect setup complete.")
} catch {
  fail("\(error)")
}
