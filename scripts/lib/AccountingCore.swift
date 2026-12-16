import CryptoKit
import Darwin
import Foundation

private let datePattern = try! NSRegularExpression(
  pattern:
    #"^([0-9]{4})\s*[-./]\s*([0-9]{1,2})\s*[-./]\s*([0-9]{1,2})\.?[\sT]+(?:(오전|오후|AM|PM)\s*)?([0-9]{1,2}):([0-9]{2}):([0-9]{2})(?:\s*(AM|PM)|\+09:00)?$"#,
  options: [.caseInsensitive])
private let cashPattern = try! NSRegularExpression(
  pattern: #"^-?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)$"#)
private let whitespace = CharacterSet.whitespacesAndNewlines.union(
  CharacterSet(charactersIn: "\u{feff}"))
private func calendarDay(_ y: Int, _ m: Int, _ d: Int) throws -> String {
  let leap = y % 4 == 0 && (y % 100 != 0 || y % 400 == 0)
  let lengths = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  guard (1...12).contains(m), (1...lengths[m - 1]).contains(d) else {
    throw CoreFailure("유효한 날짜를 YYYY-MM-DD로 지정하세요.")
  }
  return String(format: "%04d-%02d-%02d", y, m, d)
}
private let isoClock: ISO8601DateFormatter = ISO8601DateFormatter()
struct CellRequest: Decodable {
  let kind, text: String
  let numeric: Bool
}
struct CellResult: Encodable {
  var text: String?
  var number: Double?
  var error: String?
}
private func normalizeCell(_ cell: CellRequest) -> CellResult {
  let raw = cell.text.trimmingCharacters(in: whitespace)
  do {
    switch cell.kind {
    case "day":
      let parts = raw.split(separator: "-", omittingEmptySubsequences: false)
      guard parts.count == 3, let y = Int(parts[0]), let m = Int(parts[1]), let d = Int(parts[2]),
        (0...9999).contains(y),
        try calendarDay(y, m, d) == cell.text
      else { throw CoreFailure("유효한 날짜를 YYYY-MM-DD로 지정하세요.") }
      return CellResult(text: cell.text)
    case "won", "blankWon":
      var amount = raw
      if amount.last == "원" {
        amount.removeLast()
        amount = amount.trimmingCharacters(in: whitespace)
      }
      if cell.kind == "blankWon" && (amount.isEmpty || amount == "-") {
        return CellResult(number: 0)
      }
      guard
        cashPattern.firstMatch(in: amount, range: NSRange(amount.startIndex..., in: amount)) != nil
      else { throw CoreFailure("원화 금액 열의 형식을 확인하세요.") }
      guard let n = Int64(amount.replacingOccurrences(of: ",", with: "")),
        (-9_007_199_254_740_991...9_007_199_254_740_991).contains(n)
      else { throw CoreFailure("원 단위 정수 범위를 벗어났습니다.") }
      return CellResult(number: Double(n))
    case "serial":
      guard let date = isoClock.date(from: raw.replacingOccurrences(of: " ", with: "T") + "Z")
      else { throw CoreFailure("시트 거래일시를 확인하세요.") }
      return CellResult(number: date.timeIntervalSince1970 / 86400 + 25569)
    case "timestamp":
      if cell.numeric, let n = Double(raw), n >= 36526 && n < 73050 {
        let iso = isoClock.string(
          from: Date(timeIntervalSince1970: (n * 86400).rounded() - 25569 * 86400))
        return CellResult(text: String(iso.prefix(19)).replacingOccurrences(of: "T", with: " "))
      }
      guard let match = datePattern.firstMatch(in: raw, range: NSRange(raw.startIndex..., in: raw))
      else { return CellResult() }
      let string = raw as NSString
      func part(_ i: Int) -> String {
        let r = match.range(at: i)
        return r.location == NSNotFound ? "" : string.substring(with: r)
      }
      let marker = (part(4).isEmpty ? part(8) : part(4)).uppercased()
      let h = Int(part(5))!
      let m = Int(part(6))!
      let s = Int(part(7))!
      guard h < 24, m < 60, s < 60, marker.isEmpty || (1...12).contains(h) else {
        return CellResult()
      }
      let date = try calendarDay(Int(part(1))!, Int(part(2))!, Int(part(3))!)
      let hour = marker.isEmpty ? h : h % 12 + (["오후", "PM"].contains(marker) ? 12 : 0)
      return CellResult(text: date + String(format: " %02d:%02d:%02d", hour, m, s))
    default: throw CoreFailure("알 수 없는 입력 형식")
    }
  } catch { return CellResult(error: (error as? CoreFailure)?.message ?? "입력 형식 오류") }
}

// Preserve property insertion order, including keys whose Unicode spellings are canonically equivalent.
private func jsonString(_ input: String) -> String {
  var result = "\""
  for s in input.unicodeScalars {
    switch s.value {
    case 34: result += "\\\""
    case 92: result += "\\\\"
    case 8: result += "\\b"
    case 9: result += "\\t"
    case 10: result += "\\n"
    case 12: result += "\\f"
    case 13: result += "\\r"
    case 0...31: result += String(format: "\\u%04x", s.value)
    default: result.unicodeScalars.append(s)
    }
  }
  return result + "\""
}
// ECMAScript JSON uses fixed notation for exponents -6 through 20.
private func jsonNumber(_ number: Double) -> String {
  if number == 0 { return "0" }
  let sign = number < 0 ? "-" : ""
  let exponentParts = String(abs(number)).lowercased().split(separator: "e")
  let parts = exponentParts[0].split(separator: ".")
  var digits = String(parts.joined())
  var point = parts[0].count + (exponentParts.count > 1 ? Int(exponentParts[1])! : 0)
  while digits.first == "0" {
    digits.removeFirst()
    point -= 1
  }
  while digits.last == "0" { digits.removeLast() }
  if point > 21 || point <= -6 {
    let rest = digits.dropFirst()
    return sign + String(digits.prefix(1)) + (rest.isEmpty ? "" : "." + rest) + "e"
      + (point > 0 ? "+" : "") + String(point - 1)
  }
  if point <= 0 { return sign + "0." + String(repeating: "0", count: -point) + digits }
  if point >= digits.count {
    return sign + digits + String(repeating: "0", count: point - digits.count)
  }
  return sign + String(digits.prefix(point)) + "." + digits.dropFirst(point)
}
private struct RecordValue: Decodable {
  struct Field: Decodable {
    let key: String
    let value: RecordValue
  }
  let kind: String
  let value: String?
  let number: Double?
  let fields: [Field]?
  let items: [RecordValue]?
  func render(_ pretty: Bool, _ depth: Int = 0) throws -> String {
    let indent = String(repeating: "  ", count: depth)
    func block(_ open: String, _ entries: [String], _ close: String) -> String {
      if entries.isEmpty { return open + close }
      if !pretty { return open + entries.joined(separator: ",") + close }
      let line = "\n" + indent + "  "
      return open + line + entries.joined(separator: "," + line) + "\n" + indent + close
    }
    switch kind {
    case "object":
      return try block(
        "{",
        (fields ?? []).map {
          jsonString($0.key) + (pretty ? ": " : ":") + (try $0.value.render(pretty, depth + 1))
        }, "}")
    case "array": return try block("[", (items ?? []).map { try $0.render(pretty, depth + 1) }, "]")
    case "string": return jsonString(value ?? "")
    case "number":
      guard let number, number.isFinite else { throw CoreFailure("승인 기록 숫자 오류") }
      return jsonNumber(number)
    case "true", "false", "null": return kind
    default: throw CoreFailure("승인 기록 형식 오류")
    }
  }
}

struct Movement: Decodable {
  let at: String
  let credit, debit, balance: Int64
}

struct Point: Codable, Equatable {
  let at: String
  let amount, balance: Int64
}

struct BankInput: Decodable {
  struct Range: Decodable { let from, to: String }
  struct Evidence: Decodable {
    struct Totals: Decodable { let credit, debit: Int64 }
    let issues: [String]
    let explicitEmpty: Bool?
    let totalCount: Int?
    let bankTotals: Totals?
    let currentBalance: Int64?
  }
  let range: Range
  let checkedDay: String
  let rows: [Movement]
  let evidence: Evidence
}

struct BankResult: Encodable {
  var issues: [String]
  var reverse = false
  var creditCount = 0, debitCount = 0
  var creditTotal: Int64 = 0, debitTotal: Int64 = 0
  var last: Point?
}

func continuous(_ rows: [Movement]) -> Bool {
  zip(rows, rows.dropFirst()).allSatisfy { previous, current in
    previous.at <= current.at
      && previous.balance + current.credit - current.debit == current.balance
  }
}

func reconcile(_ input: BankInput) -> BankResult {
  let evidence = input.evidence
  var result = BankResult(issues: evidence.issues)
  let rows = input.rows
  if rows.contains(where: {
    $0.at.prefix(10) < input.range.from || $0.at.prefix(10) > input.range.to
  }) {
    result.issues.append("조회기간 밖의 거래가 있습니다.")
  }
  if !continuous(rows) {
    result.reverse = true
    if !continuous(Array(rows.reversed())) {
      result.issues.append("거래 순서 또는 연속 잔액이 일치하지 않습니다.")
    }
  }
  if rows.isEmpty && evidence.explicitEmpty != true && evidence.totalCount != 0 {
    result.issues.append("은행의 0건 표시를 확인할 수 없습니다.")
  }
  if let count = evidence.totalCount, count != rows.count {
    result.issues.append("은행 표시 건수와 수집 건수가 다릅니다.")
  }
  for row in rows {
    if row.credit > 0 {
      result.creditTotal += row.credit
      result.creditCount += 1
    }
    if row.debit > 0 {
      result.debitTotal += row.debit
      result.debitCount += 1
    }
  }
  if let totals = evidence.bankTotals,
    totals.credit != result.creditTotal || totals.debit != result.debitTotal
  {
    result.issues.append("은행 표시 합계와 입출금 합계가 다릅니다.")
  }
  if let last = result.reverse ? rows.first : rows.last {
    result.last = Point(at: last.at, amount: last.credit - last.debit, balance: last.balance)
    if input.range.to == input.checkedDay, let balance = evidence.currentBalance,
      last.balance != balance
    {
      result.issues.append("마지막 거래 잔액과 현재잔액이 다릅니다.")
    }
  }
  return result
}

struct MemberState: Decodable {
  let id: String
  let welcome, entry, alias, direct, firstGreeting, invite: String?
  let issue: String?
}
struct DailyInput: Decodable {
  let members: [MemberState]
  let manual, approved: Bool
  let pendingWelcome: [String]
}
struct Decision: Encodable {
  let complete: Bool
  let reason: String?
}
func decisions(_ input: DailyInput) -> [Decision] {
  let needsApproval = Set(input.pendingWelcome)
  return input.members.map { m in
    let issue = !(m.issue ?? "").isEmpty
    let complete = !issue && (m.welcome == "게시 확인" || (m.entry == "기참여" && m.alias != "대기"))
    var reason: String?
    if !complete {
      if ["게시 확인", "게시 결과 확인 대기"].contains(m.welcome ?? "") || m.firstGreeting == "발신 확인 대기"
        || m.direct == "발신 확인 대기" || m.invite == "초대 결과 확인 대기" || m.entry == "입장 대기"
      {
        reason = "verification"
      } else if !issue {
        if input.manual {
          reason = "manual"
        } else if !input.approved || needsApproval.contains(m.id) {
          reason = "approval"
        }
      }
    }
    return Decision(complete: complete, reason: reason)
  }
}

// A pair contains ordinal codes for the transaction key and text fields.
struct BookRow: Codable {
  let key, index, description, memo: Int
}
struct BookPair: Decodable { let expected, actual: [BookRow] }
struct Match: Encodable { let transaction, row: Int }
struct Conflict: Encodable {
  let row: Int
  let fields: [String]
}
struct Differences: Encodable {
  var matches: [Match] = [], missing: [Int] = [], extraRows: [Int] = [], conflicts: [Conflict] = []
}
func compare(_ pair: BookPair) -> Differences {
  var groups: [Int: [BookRow]] = [:]
  var order: [Int] = []
  for row in pair.actual {
    if groups[row.key] == nil { order.append(row.key) }
    groups[row.key, default: []].append(row)
  }
  var result = Differences()
  for item in pair.expected {
    guard var group = groups[item.key], !group.isEmpty else {
      result.missing.append(item.index)
      continue
    }
    func conflicts(_ row: BookRow) -> [String] {
      var fields: [String] = []
      if row.description != 0 && item.description != 0 && row.description != item.description {
        fields.append("description")
      }
      if row.memo != 0 && item.memo != 0 && row.memo != item.memo { fields.append("bankMemo") }
      return fields
    }
    let row = group.remove(at: group.firstIndex(where: { conflicts($0).isEmpty }) ?? 0)
    groups[item.key] = group
    result.matches.append(Match(transaction: item.index, row: row.index))
    let fields = conflicts(row)
    if !fields.isEmpty { result.conflicts.append(Conflict(row: row.index, fields: fields)) }
  }
  result.extraRows = order.flatMap { (groups[$0] ?? []).map(\.index) }
  return result
}

struct TierChange: Decodable {
  struct Tier: Decodable { let tier, reason: String? }
  let before, after: Tier
}
func eligibility(_ change: TierChange) -> String {
  let known = ["일반회원", "권리회원"]
  if change.before.tier == known[0] && change.after.tier == known[1]
    && ["monthly-paid", "annual-paid"].contains(change.after.reason ?? "")
  {
    return "include"
  }
  if known.contains(change.before.tier ?? "") && known.contains(change.after.tier ?? "") {
    return "exclude"
  }
  return "hold"
}

struct Allocation: Decodable {
  let member: String
  let year: Int?
  let amount: Int
}
struct MemberTotal: Encodable {
  var count = 0, amount = 0
}
func memberTotals(_ rows: [Allocation]) -> [String: MemberTotal] {
  var totals: [String: MemberTotal] = [:]
  for row in rows {
    let key = row.member.lowercased() + "/" + (row.year.map(String.init) ?? "null")
    totals[key, default: MemberTotal()].count += 1
    totals[key, default: MemberTotal()].amount += row.amount
  }
  return totals
}

struct CoreFailure: Error {
  let message: String
  init(_ message: String) { self.message = message }
}
struct CheckpointInput: Decodable {
  let bank, annual: [Point]
  let saved: Point?
  let opening, checksum, pivot: Int64?
}
func checkpoint(_ input: CheckpointInput) throws -> Point {
  guard let last = input.bank.last else { throw CoreFailure("은행 원장 거래 없음") }
  if input.saved == nil {
    guard input.annual.last == last, let opening = input.opening, let checksum = input.checksum,
      checksum == input.pivot && checksum == last.balance - opening
    else {
      throw CoreFailure("두 장부의 마지막 거래 또는 결산이 다릅니다. 직전 검산 결과의 기준 거래를 전달하세요.")
    }
  }
  let point = input.saved ?? last
  for (name, entries) in [("bank", input.bank), ("annual", input.annual)] {
    let count = entries.filter { $0 == point }.count
    guard count == 1 else { throw CoreFailure("\(name) 기준 거래의 출현 횟수 \(count) (기대 1)") }
  }
  return point
}
struct Settlement: Decodable {
  let checksum, pivot: Int64
  let opening, closing: Int64?
}
struct BookCheck: Decodable {
  let pairs: [BookPair]
  let settlement: Settlement?
}
struct Totals: Encodable {
  let checksum, pivot, difference: Int64
  var balanceChange: Int64?
}
struct CheckedBooks: Encodable {
  let books: [Differences]
  var totals: Totals?
  var issues: [String] = []
}
func checkBooks(_ input: BookCheck) -> CheckedBooks {
  var output = CheckedBooks(books: input.pairs.map(compare))
  if let s = input.settlement {
    var totals = Totals(checksum: s.checksum, pivot: s.pivot, difference: s.checksum - s.pivot)
    if let opening = s.opening, let closing = s.closing {
      totals.balanceChange = closing - opening
      if totals.balanceChange != s.checksum { output.issues.append("계좌 기초·기말잔액 차이와 체크썸 불일치") }
    }
    if totals.difference != 0 { output.issues.append("체크썸과 결산 피벗 불일치") }
    output.totals = totals
  }
  return output
}

struct CategoryAudit: Decodable {
  struct Row: Codable {
    let row: Int
    let kind, category: String
    let at: String?
    let amount: Int?
    let blank: Bool
  }
  struct Pivot: Decodable {
    let label, category: String
    let count, amount: Int?
  }
  let rows: [Row], pivot: [Pivot]
}
struct AuditResult: Encodable {
  struct OpenRow: Encodable {
    let row: Int
    let kind: String
    let amount: Int
    let at: String
  }
  var rows: [OpenRow] = []
  var totalCount = 0, totalAmount = 0
}
func categoryAudit(_ input: CategoryAudit) throws -> AuditResult {
  var result = AuditResult()
  var groups: [[String]: MemberTotal] = [:]
  let directions = ["수입", "지출"]
  for row in input.rows {
    guard directions.contains(row.kind) else {
      if !row.blank && !["이월", "분개", "통장이전"].contains(row.kind) {
        throw CoreFailure("ledger_direction_unrecognized")
      }
      continue
    }
    if row.category == "승인 후 전액취소" { continue }
    guard let amount = row.amount else { throw CoreFailure("ledger_amount_invalid") }
    let key = [row.kind, row.category]
    groups[key, default: MemberTotal()].count += 1
    groups[key, default: MemberTotal()].amount += amount
    result.totalCount += 1
    result.totalAmount += amount
    if row.category.isEmpty {
      guard let at = row.at else { throw CoreFailure("ledger_unclassified_date_invalid") }
      result.rows.append(.init(row: row.row, kind: row.kind, amount: amount, at: at))
    }
  }
  var direction: String?
  var subtotal = MemberTotal()
  for row in input.pivot {
    if row.label == "총계" {
      guard direction == nil, groups.isEmpty, row.count == result.totalCount,
        row.amount == result.totalAmount
      else { throw CoreFailure("ledger_pivot_category_mismatch") }
      return result
    }
    if directions.contains(row.label) {
      guard direction == nil else { throw CoreFailure("ledger_pivot_subtotal_missing") }
      direction = row.label
      subtotal = MemberTotal()
    } else if let group = direction, row.label == group + " 총계" {
      guard row.count == subtotal.count && row.amount == subtotal.amount
      else { throw CoreFailure("ledger_pivot_subtotal_mismatch") }
      direction = nil
      continue
    } else if direction == nil || !row.label.isEmpty {
      throw CoreFailure("ledger_pivot_direction_invalid")
    }
    guard let group = direction, let source = groups.removeValue(forKey: [group, row.category]),
      source.count == row.count && source.amount == row.amount
    else {
      throw CoreFailure("ledger_pivot_category_mismatch")
    }
    subtotal.count += source.count
    subtotal.amount += source.amount
  }
  throw CoreFailure("ledger_pivot_grand_total_missing")
}

struct AppendCheck: Decodable {
  let matches: Int
  let missing: [Int]
  let name: String
}
func appendIndices(_ inputs: [AppendCheck]) throws -> [[Int]] {
  try inputs.map { part in
    for (offset, number) in part.missing.enumerated() where number != part.matches + offset + 1 {
      throw CoreFailure(part.name + " 과거 누락행의 삽입 위치를 확인하세요.")
    }
    return part.missing
  }
}
struct ClosingInput: Decodable {
  struct Amounts: Decodable { let debit, credit: Int64 }
  let amounts: [Amounts], footer: Amounts
  let firstRow: Int
  let bankLast, annualLast, last: Point
  let matched: Bool
  let difference: Int64?
}
struct ClosingResult: Encodable { let complete, matchesFooter: Bool }
func closing(_ input: ClosingInput) -> ClosingResult {
  let debit = input.amounts.reduce(Int64(0)) { $0 + $1.debit }
  let credit = input.amounts.reduce(Int64(0)) { $0 + $1.credit }
  let footer = input.firstRow == 4 && debit == input.footer.debit && credit == input.footer.credit
  return ClosingResult(
    complete: input.matched && input.difference == 0 && footer && input.bankLast == input.last
      && input.annualLast == input.last, matchesFooter: footer)
}

func title(_ generation: Int) -> String { generation <= 15 ? "선배님" : "동문님" }
struct InviteInput: Decodable {
  let name: String
  let generation, year: Int
  let facultyPaid: Bool
  let template: String
}
struct InviteText: Encodable { let greeting, invite, desired: String }
func invitation(_ p: InviteInput) -> InviteText {
  let prefix = "졸업" + String(p.generation) + "기 " + p.name + " " + title(p.generation)
  let greeting = "안녕하세요 " + prefix + ".\n저는 동국대학교한의과대학동문회에서 수석부회장으로 봉사하고 있는 16기 박종웅입니다."
  let body = p.template.replacingOccurrences(of: "{이름}", with: p.name)
    .replacingOccurrences(of: "{호칭}", with: title(p.generation))
    .replacingOccurrences(of: "{연도}", with: String(p.year))
    .replacingOccurrences(of: "{대납표기}", with: p.facultyPaid ? " (외래교수회 대납)" : "")
  return InviteText(
    greeting: greeting, invite: body,
    desired: "동국한의" + String(p.generation) + "기 " + p.name + " 정회원")
}
struct WelcomeLine: Decodable {
  let generation: Int
  let academic: String?
  let name, alias: String
}
struct WelcomeText: Encodable {
  let order: [Int]
  let lines: String
}
func welcome(_ people: [WelcomeLine]) -> WelcomeText {
  let order = people.indices.sorted { a, b in
    people[a].generation == people[b].generation
      ? a < b : people[a].generation < people[b].generation
  }
  var last: Int?
  let lines = order.map { i in
    let p = people[i]
    let grade =
      p.generation == last
      ? "" : "졸업" + String(p.generation) + "기" + (p.academic.map { "(" + $0 + ")" } ?? "") + " "
    last = p.generation
    return grade + p.name + " " + title(p.generation) + " @" + p.alias
  }
  return WelcomeText(order: order, lines: lines.joined(separator: ",\n"))
}

struct AllocationWindow: Decodable {
  struct AnnualRow: Decodable {
    let at: String?
    let split, hasBalance: Bool
    let category: String
    let amount: Int64?
  }
  struct RowMatch: Decodable { let transaction, row: Int }
  let complete, throughCheckpoint, checked, matched, footer: Bool
  let difference, balanceChange, checksum: Int64?
  let count, firstRow: Int
  let transactions: [Movement]
  let anchor: Point
  let bank, annual: [RowMatch]
  let rows: [AnnualRow]
}
struct WindowResult: Encodable {
  struct Entry: Encodable {
    let row, bankRow: Int
    let at: String
    let amount, balance: Int64
    let feeRows: [Int]
  }
  struct Open: Encodable {
    let row: Int
    let reason: String
    let amount: Int64?
  }
  var entries: [Entry] = []
  var unclassified: [Open] = []
}
func allocations(_ input: AllocationWindow) throws -> WindowResult {
  guard input.complete && input.throughCheckpoint && input.checked && input.matched && input.footer,
    input.difference == 0, input.balanceChange == input.checksum,
    input.transactions.count == input.count
  else {
    throw CoreFailure("두 장부·은행·잔액 검산 미완료 (대조 건수 \(input.count)).")
  }
  guard let first = input.transactions.first, first.at == input.anchor.at,
    first.credit - first.debit == input.anchor.amount, first.balance == input.anchor.balance
  else {
    throw CoreFailure("조회 첫 거래와 검산 시작 거래 불일치")
  }
  func index(_ matches: [AllocationWindow.RowMatch]) -> [Int: Int] {
    Dictionary(matches.map { ($0.transaction, $0.row) }, uniquingKeysWith: { _, last in last })
  }
  let bank = index(input.bank)
  let annual = index(input.annual)
  var result = WindowResult()
  for (i, tx) in input.transactions.enumerated() where i > 0 && tx.credit != 0 {
    guard let row = annual[i + 1], let bankRow = bank[i + 1],
      input.rows.indices.contains(row - input.firstRow)
    else {
      throw CoreFailure("은행 순번 \(i+1)의 두 장부 행 누락")
    }
    let start = row - input.firstRow
    var details = [start]
    if input.rows[start].split {
      details = Array(
        input.rows.indices.dropFirst(start + 1).prefix {
          !input.rows[$0].hasBalance && input.rows[$0].at == tx.at
        })
      let amounts = details.compactMap { input.rows[$0].amount }
      if amounts.count != details.count || amounts.reduce(0, +) != tx.credit {
        result.unclassified.append(.init(row: row, reason: "분개 합계 대조 필요", amount: tx.credit))
        continue
      }
    }
    let fees = details.filter { input.rows[$0].category == "회비수입" }.map { input.firstRow + $0 }
    for n in details where input.rows[n].category.isEmpty {
      result.unclassified.append(
        .init(row: input.firstRow + n, reason: "거래구분 미확인", amount: input.rows[n].amount))
    }
    if !fees.isEmpty {
      result.entries.append(
        .init(
          row: row, bankRow: bankRow, at: tx.at, amount: tx.credit, balance: tx.balance,
          feeRows: fees))
    }
  }
  return result
}

struct RouteInput: Decodable {
  let claimCount: Int
  let welcomed, apply, target, hasIssue, hasPersonalEvidence: Bool
}
func route(_ r: RouteInput) throws -> String {
  if r.claimCount > 1 || (r.welcomed && r.claimCount == 0) {
    throw CoreFailure("회원별 환영 게시 예약·영수증 연결 확인 필요")
  }
  if r.apply && r.claimCount == 0 { return "advance" }
  if r.target && !r.hasIssue && (r.claimCount > 0 || r.hasPersonalEvidence) { return "verify" }
  return "hold"
}
struct NoticeState: Decodable {
  let delivered, directPending, newRoom, greeted, greetingPending, hasGreeting: Bool
}
func nextNotice(_ s: NoticeState) throws -> String {
  if s.delivered { return "complete" }
  if s.directPending { throw CoreFailure("기존 1:1 회비 안내 발신 결과 확인 대기") }
  if s.newRoom && !s.greeted {
    if s.greetingPending { throw CoreFailure("기존 첫 인사의 본인 발신 기록 확인 대기") }
    if !s.hasGreeting { throw CoreFailure("계획에 첫 인사 승인 문구가 없어 새 계획 확인 필요") }
    return "firstGreeting"
  }
  return "direct"
}
struct QuestionInput: Decodable {
  let command, date, today: String
  let count: Int?
}
func questionAction(_ q: QuestionInput) throws -> String {
  guard q.date == q.today else { throw CoreFailure("question_date_mismatch") }
  switch q.command {
  case "claim":
    guard let count = q.count, count > 0 else { throw CoreFailure("empty_question") }
    return "claim"
  case "asked": return "asked"
  default: throw CoreFailure("unknown_question_action")
  }
}

struct VerifiedInput: Decodable {
  struct Location: Decodable, Hashable { let year, row: Int }
  struct Window: Decodable {
    let queriedAt: String
    let newCount: Int
    let from, to: Point
  }
  let window, scope: Window
  let bankAdded, annualAdded: Int
  let rows, previouslyOpen: [Int]
  let locations, previouslyOpenLocations: [Location]?
}
struct VerifiedResult: Encodable {
  let status: String
  let newTransactions, bankAdded, annualAdded, unclassified: Int
}
func verified(_ proof: VerifiedInput) throws -> VerifiedResult {
  let w = proof.window
  let s = proof.scope
  guard w.queriedAt == s.queriedAt && w.newCount == s.newCount && w.from == s.from && w.to == s.to
  else { throw CoreFailure("ledger_mismatch") }
  guard
    s.newCount >= 0 && proof.bankAdded >= 0 && proof.annualAdded >= 0
      && proof.bankAdded <= s.newCount && proof.annualAdded <= s.newCount
  else { throw CoreFailure("invalid_counts") }
  guard proof.rows.allSatisfy({ $0 >= 4 }) else { throw CoreFailure("invalid_unclassified_rows") }
  // Older receipts contain only row numbers. At a year boundary, the same
  // row number can refer to two distinct transactions in different tabs.
  let unresolved: Int
  if let locations = proof.locations {
    guard let previous = proof.previouslyOpenLocations,
      let start = Int(w.from.at.prefix(4)), let end = Int(w.to.at.prefix(4)), start <= end,
      Set(locations.map(\.row)) == Set(proof.rows),
      previous.map(\.row) == proof.previouslyOpen,
      (locations + previous).allSatisfy({ $0.row >= 4 && (start...end).contains($0.year) })
    else { throw CoreFailure("invalid_unclassified_locations") }
    unresolved = Set(locations + previous).count
  } else {
    unresolved = Set(proof.rows + proof.previouslyOpen).count
  }
  return VerifiedResult(
    status: "verified", newTransactions: s.newCount, bankAdded: proof.bankAdded,
    annualAdded: proof.annualAdded,
    unclassified: unresolved)
}
struct Coverage: Decodable {
  struct Row: Decodable {
    let row: Int
    let at: String?
    let amount: Int?
    let sheetId: Int?
  }
  let sheetId: Int
  let rows: [Row], cases: [Row]
}
func missingCases(_ coverage: Coverage) -> [Int] {
  let cases = Dictionary(coverage.cases.map { ($0.row, $0) }, uniquingKeysWith: { _, item in item })
  return coverage.rows.compactMap { row in
    guard let item = cases[row.row],
      item.sheetId == coverage.sheetId && item.at == row.at && item.amount == row.amount
    else { return row.row }
    return nil
  }
}

struct BookingInput: Decodable {
  struct Candidate: Decodable {
    let id, label: String
    let index: Int
  }
  struct Incoming: Decodable {
    let key: String
    let label: String?
  }
  let candidateRows: [Candidate], incoming: [Incoming], explicitKeys: [String]
}
struct Booking: Encodable { let explicit, inferred: Int? }
func bookings(_ input: BookingInput) -> [Booking] {
  let explicit = Dictionary(
    input.explicitKeys.enumerated().map { ($0.element, $0.offset) },
    uniquingKeysWith: { first, _ in first })
  var candidates: [String: [String: Int]] = [:]
  for row in input.candidateRows { candidates[row.label, default: [:]][row.id] = row.index }
  return input.incoming.map { item in
    if let i = explicit[item.key] { return Booking(explicit: i, inferred: nil) }
    if let label = item.label, let ids = candidates[label], ids.count == 1 {
      return Booking(explicit: nil, inferred: ids.values.first)
    }
    return Booking(explicit: nil, inferred: nil)
  }
}

struct ReviewStep: Decodable {
  let code: Int?
  let status: String?
  let remaining, open, unclassified: Int?
  let deferred, asked: Bool
}
func reviewStep(_ r: ReviewStep) -> String {
  guard r.code == 0 && r.status == "checked", let remaining = r.remaining, remaining >= 0,
    let open = r.open, open >= remaining, let unclassified = r.unclassified, unclassified >= 0
  else {
    return "review_pending"
  }
  if remaining == 0 { return open > 0 ? "awaiting_evidence" : "no_questions" }
  if r.deferred { return "next_day" }
  return r.asked ? "asked" : "relay"
}
struct RequestState: Decodable { let status, nextAction: String? }
func requestStep(_ r: RequestState) -> String {
  if r.status == "new" { return "new" }
  if r.status == "pending" && r.nextAction == "read_existing_result" {
    return "read_existing_result"
  }
  return "verify"
}
struct ProofState: Decodable {
  let code: Int?
  let status: String?
  let counts: [Int?]
}
func proofState(_ s: ProofState) -> String {
  if s.code == 2 && s.status == "pending" { return "partial" }
  if s.code == 0 && s.status == "verified" && s.counts.count == 4
    && s.counts.allSatisfy({ ($0 ?? -1) >= 0 })
  {
    return "success"
  }
  return "failed"
}
struct CombinedState: Decodable {
  let member, review: String
  let awaitingEvidence: Bool
}
func combinedState(_ s: CombinedState) -> String {
  s.member == "success" && (s.awaitingEvidence || !["asked", "no_questions"].contains(s.review))
    ? "partial" : s.member
}

// A contact preference changes whom the office contacts, never the dues ledger or tier.
private struct ContactEvent: Codable, Equatable {
  let id: String
  let year: Int
  let day, source: String
  let kind: String
  let paid, due, ledgerRow: Int?
  let until, friendId, incomingLog: String?
  var replyReceipt: String?
  var key: String { id + "/" + source }
  var period: String { id + "/" + String(year) }

  func validate(_ today: String) throws {
    guard UUID(uuidString: id)?.uuidString.lowercased() == id,
      (2000...9999).contains(year), validDay(day), day <= today,
      source.range(of: #"^[a-zA-Z0-9._/-]{1,100}$"#, options: .regularExpression) != nil,
      ["decline", "resume", "payment", "claimed", "defer", "review"].contains(kind),
      [friendId, incomingLog, replyReceipt].compactMap({ $0 }).allSatisfy({ value in
        guard let number = Int64(value) else { return false }
        return number > 0 && String(number) == value
      })
    else { throw CoreFailure("회신 UUID·귀속연도·날짜·근거 참조·유형을 확인하세요.") }
    if let incomingLog, let replyReceipt, Int64(incomingLog)! >= Int64(replyReceipt)! {
      throw CoreFailure("상대 회신 뒤의 본인 발신 영수증이 필요합니다.")
    }
    if kind == "payment" {
      guard let paid, let due, paid > 0, due > 0, (ledgerRow ?? 0) > 0 else {
        throw CoreFailure("검산된 납부액·기준액·장부 행이 필요합니다.")
      }
    } else if paid != nil || due != nil || ledgerRow != nil {
      throw CoreFailure("검산한 납부 내역은 payment로 구분하세요.")
    }
    if kind == "defer" {
      guard let until, validDay(until), until >= day else { throw CoreFailure("유예 기한 확인 필요") }
    } else if until != nil { throw CoreFailure("유예 건에만 기한을 지정하세요.") }
    if (kind == "decline" || kind == "resume") && friendId == nil {
      throw CoreFailure("유지 의사를 확인한 본인의 친구 ID가 필요합니다.")
    }
  }
}

private func validDay(_ value: String) -> Bool {
  let d = value.split(separator: "-").compactMap { Int($0) }
  return d.count == 3 && (try? calendarDay(d[0], d[1], d[2])) == value
}

private struct ContactCandidate: Decodable {
  let id: String
  let year, paid, due: Int?
  let friendId, revision: String?
}
private struct ContactRequest: Decodable {
  let today, mode: String
  let history: [ContactEvent]
  let changes: [ContactEvent]
  let candidates: [ContactCandidate]
}
private struct ContactResult: Encodable {
  struct Row: Encodable {
    let reason: String?
    var revision: String? = nil
    var remaining: Int? = nil
    var steps: [String] = []
  }
  var rows: [Row] = []
  var additions: [ContactEvent] = []
  var replies: [Int: String] = [:]
}

private func contacts(_ input: ContactRequest) throws -> ContactResult {
  guard validDay(input.today), ["review", "plan", "existing", "reminders"].contains(input.mode)
  else { throw CoreFailure("회신 처리 기준일 또는 모드 오류") }
  var result = ContactResult()
  var seen = [String: ContactEvent](), latest = [String: String]()
  var preference = [String: ContactEvent](), payments = [String: ContactEvent]()
  var pending = [String: ContactEvent](), peers = [String: String]()
  var deferrals = [String: String]()
  var memberPeers = [String: String]()
  var seenReplies = Set<String>()
  for (i, e) in (input.history + input.changes).enumerated() {
    let change = i >= input.history.count
    try e.validate(input.today)
    if var old = seen[e.key] {
      guard change else { throw CoreFailure("회신 이력에 같은 근거가 중복됩니다.") }
      if old.replyReceipt == nil, let receipt = e.replyReceipt {
        old.replyReceipt = receipt
        guard old == e, let index = input.history.firstIndex(where: { $0.key == e.key }),
          seenReplies.insert(receipt).inserted else { throw CoreFailure("기존 회신 또는 답톡 영수증 연결 충돌") }
        result.replies[index] = receipt
        seen[e.key] = old
        result.rows.append(.init(reason: "기존 회신에 답톡 영수증 연결"))
        continue
      }
      guard old == e else { throw CoreFailure("같은 회신 근거에 다른 처리 내용이 있습니다.") }
      result.rows.append(.init(reason: "이미 기록한 회신"))
      continue
    }
    guard e.day >= latest[e.id, default: ""] else { throw CoreFailure("나중에 확인된 회신이 있습니다. 순서를 확인하세요.") }
    if let reply = e.replyReceipt, !seenReplies.insert(reply).inserted {
      throw CoreFailure("다른 회신에 연결된 답톡 영수증입니다.")
    }
    if let peer = e.friendId {
      guard (peers[peer] == nil || peers[peer] == e.id),
        (memberPeers[e.id] == nil || memberPeers[e.id] == peer)
      else { throw CoreFailure("친구 ID와 동문 UUID 연결 충돌") }
      peers[peer] = e.id
      memberPeers[e.id] = peer
    }
    seen[e.key] = e
    latest[e.id] = e.day
    var steps = [String]()
    switch e.kind {
    case "decline":
      preference[e.id] = e
      steps = ["일반회원 판정과 안내 명단 제외 확인", "회신", "대화명 변경", "퇴장과 재초대 제외 확인"]
    case "resume":
      guard let prior = preference[e.id], prior.kind == "decline", prior.friendId == e.friendId else {
        throw CoreFailure("기존 유지 거부와 같은 동문·친구 연결이 필요합니다.")
      }
      preference[e.id] = e
      steps = ["현재 회비·등급·참여 확인 후 새 안내 계획 검토"]
    case "payment":
      pending[e.period] = nil
      payments[e.period] = e
      steps = (e.paid! >= e.due!) ? ["완납 감사 회신"] : ["잔액 확인", "회신"]
    case "defer":
      deferrals[e.period] = e.until
      steps = ["기한까지 안내 보류", "회신"]
    case "claimed", "review":
      pending[e.period] = e
      steps = ["은행·회신 근거 대조", "회신"]
    default: throw CoreFailure("확인되지 않은 회신 유형")
    }
    if change {
      if e.replyReceipt != nil { steps.removeAll { $0 == "회신" || $0 == "완납 감사 회신" } }
      if preference[e.id]?.kind == "decline" && e.kind != "decline" {
        steps = ["연락 제외 유지 · 회계 확인만 진행"]
      }
      result.additions.append(e)
      result.rows.append(.init(reason: nil, remaining: e.kind == "payment" ? max(0, e.due! - e.paid!) : nil, steps: steps))
    }
  }
  var roster = Set<String>()
  for c in input.candidates {
    let id = c.id.lowercased()
    var row = ContactResult.Row(reason: nil)
    if UUID(uuidString: id) == nil {
      row = .init(reason: "동문 UUID 확인 필요")
    } else if let peer = c.friendId, let matched = peers[peer], matched != id {
      row = .init(reason: "친구 ID와 동문 UUID 연결 충돌")
    } else if let pref = preference[id], pref.kind == "decline" {
      row = .init(reason: "권리회원 유지 거부")
    } else if let peer = c.friendId, let matched = memberPeers[id], matched != peer {
      row = .init(reason: "동문 UUID와 친구 ID 연결 충돌")
    } else if input.mode == "existing", let pref = preference[id], pref.source != c.revision {
      row = .init(reason: "의사 변경 후 새 계획 필요")
    } else if input.mode == "reminders" {
      guard let year = c.year, (2000...9999).contains(year), let due = c.due, let paid = c.paid,
        due > 0, paid >= 0 else {
        result.rows.append(.init(reason: "귀속연도·기준액·납부액 확인 필요")); continue
      }
      let period = id + "/" + String(year)
      if !roster.insert(period).inserted { throw CoreFailure("안내 명단에 같은 연도·동문 UUID가 중복됩니다.") }
      if paid >= due || (payments[period].map { $0.paid! >= $0.due! } ?? false) {
        row = .init(reason: "완납")
      } else if pending[period] != nil {
        row = .init(reason: "입금·회신 확인 중")
      } else if let until = deferrals[period], until >= input.today {
        row = .init(reason: "유예 중")
      } else if let verified = payments[period], verified.paid != paid || verified.due != due {
        row = .init(reason: "기존 회신과 금액 재대조 필요")
      } else { row.remaining = due - paid }
    } else {
      row.revision = preference[id]?.source
    }
    result.rows.append(row)
  }
  return result
}
private struct Departure: Decodable {
  let name: String
  let generation: Int
  let saved: String
  let renamed, removing, verified: Bool
  let matches, before, after: Int?
}
private struct DepartureStep: Encodable {
  let alias, action: String
}
private func departure(_ item: Departure) throws -> DepartureStep {
  guard (1...999).contains(item.generation), !item.name.isEmpty, item.name.count <= 50,
    item.name.trimmingCharacters(in: .whitespacesAndNewlines) == item.name,
    item.name.rangeOfCharacter(from: .controlCharacters) == nil
  else { throw CoreFailure("확인한 기수와 성명을 입력하세요.") }
  let alias = "동국한의\(item.generation)기 \(item.name)"
  guard item.saved == alias || item.saved == alias + " 정회원" else {
    throw CoreFailure("이전 대화명과 기수·성명 불일치")
  }
  func step(_ action: String) -> DepartureStep { DepartureStep(alias: alias, action: action) }
  if item.verified { return step("complete") }
  if item.saved != alias {
    return step(item.renamed || item.removing ? "verify-rename" : "rename")
  }
  guard let matches = item.matches else { return step("lookup") }
  if item.removing {
    guard let before = item.before, before > 1, item.after == before - 1, matches == 0 else {
      return step("verify-removal")
    }
    return step("complete")
  }
  if matches == 0 { return step("absent") }
  guard matches == 1 else { throw CoreFailure("멤버 검색 결과가 한 명이 아닙니다.") }
  return step("remove")
}
// Keep the same open file description across exec so subprocesses share the reservation.
func processLock(_ argv: [String]) -> Never {
  guard argv.count >= 3 else { exit(64) }
  let mode = argv[1]
  let path = argv[2]
  if mode == "verify-lock" {
    let other = open(path, O_RDONLY | O_CLOEXEC)
    var held = stat()
    var candidate = stat()
    guard other >= 0, fstat(3, &held) == 0, fstat(other, &candidate) == 0,
      held.st_dev == candidate.st_dev && held.st_ino == candidate.st_ino,
      flock(other, LOCK_SH | LOCK_NB) == -1 && errno == EWOULDBLOCK,
      flock(3, LOCK_EX | LOCK_NB) == 0
    else { exit(1) }
    exit(0)
  }
  guard argv.count >= 5, let count = Int(argv[3]), count >= 0, count < argv.count - 4 else {
    exit(64)
  }
  let fd = open(path, O_RDWR | O_CREAT | O_CLOEXEC, 0o600)
  guard fd >= 0 else { exit(1) }
  if flock(fd, LOCK_EX | LOCK_NB) != 0 {
    guard errno == EWOULDBLOCK else { exit(1) }
    if mode == "member-lock" && !argv.contains("locked-daily") {
      FileHandle.standardError.write(Data("다른 신규 권리회원 처리가 진행 중입니다.\n".utf8))
      exit(1)
    }
    exit(75)
  }
  if count > 0 {
    let check = Process()
    check.executableURL = URL(fileURLWithPath: argv[4])
    check.arguments = Array(argv[5..<(4 + count)])
    check.standardInput = FileHandle.nullDevice
    check.standardOutput = FileHandle.nullDevice
    check.standardError = FileHandle.nullDevice
    do { try check.run() } catch { exit(76) }
    check.waitUntilExit()
    guard check.terminationStatus == 0 else { exit(76) }
  }
  var args = Array(argv[(4 + count)...])
  if mode == "member-lock" { args += ["--lock-fd", String(fd)] }
  guard fcntl(fd, F_SETFD, 0) == 0 else { exit(1) }
  let cArgs = args.map { strdup($0) } + [nil]
  execv(args[0], cArgs)
  exit(1)
}
if let mode = CommandLine.arguments.dropFirst().first,
  ["worker-lock", "member-lock", "verify-lock"].contains(mode)
{
  processLock(CommandLine.arguments)
}

do {
  let data: Data
  if CommandLine.arguments.contains("--line") {
    FileHandle.standardOutput.write(Data("READY\n".utf8))
    guard let line = readLine() else { exit(65) }
    data = Data(line.utf8)
  } else {
    data = FileHandle.standardInput.readDataToEndOfFile()
  }
  let decoder = JSONDecoder()
  let encoder = JSONEncoder()
  let output: Data
  switch CommandLine.arguments.dropFirst().first {
  case "normalize":
    output = try encoder.encode(decoder.decode([CellRequest].self, from: data).map(normalizeCell))
  case "digest", "record":
    let pretty = CommandLine.arguments[1] == "record"
    let json = try decoder.decode(RecordValue.self, from: data).render(pretty)
    let result =
      pretty
      ? json + "\n" : SHA256.hash(data: Data(json.utf8)).map { String(format: "%02x", $0) }.joined()
    output = try encoder.encode(result)
  case "bank": output = try encoder.encode(reconcile(decoder.decode(BankInput.self, from: data)))
  case "books": output = try encoder.encode(checkBooks(decoder.decode(BookCheck.self, from: data)))
  case "checkpoint":
    output = try encoder.encode(checkpoint(decoder.decode(CheckpointInput.self, from: data)))
  case "window":
    output = try encoder.encode(allocations(decoder.decode(AllocationWindow.self, from: data)))
  case "append":
    output = try encoder.encode(appendIndices(decoder.decode([AppendCheck].self, from: data)))
  case "closing":
    output = try encoder.encode(closing(decoder.decode(ClosingInput.self, from: data)))
  case "categories":
    output = try encoder.encode(categoryAudit(decoder.decode(CategoryAudit.self, from: data)))
  case "notices":
    output = try encoder.encode(decoder.decode([InviteInput].self, from: data).map(invitation))
  case "welcome":
    output = try encoder.encode(welcome(decoder.decode([WelcomeLine].self, from: data)))
  case "proof":
    output = try encoder.encode(verified(decoder.decode(VerifiedInput.self, from: data)))
  case "coverage":
    output = try encoder.encode(missingCases(decoder.decode(Coverage.self, from: data)))
  case "route": output = try encoder.encode(route(decoder.decode(RouteInput.self, from: data)))
  case "notice":
    output = try encoder.encode(nextNotice(decoder.decode(NoticeState.self, from: data)))
  case "question":
    output = try encoder.encode(questionAction(decoder.decode(QuestionInput.self, from: data)))
  case "review-step":
    output = try encoder.encode(reviewStep(decoder.decode(ReviewStep.self, from: data)))
  case "request-step":
    output = try encoder.encode(requestStep(decoder.decode(RequestState.self, from: data)))
  case "proof-state":
    output = try encoder.encode(proofState(decoder.decode(ProofState.self, from: data)))
  case "combined":
    output = try encoder.encode(combinedState(decoder.decode(CombinedState.self, from: data)))
  case "bookings":
    output = try encoder.encode(bookings(decoder.decode(BookingInput.self, from: data)))
  case "dues":
    output = try encoder.encode(memberTotals(decoder.decode([Allocation].self, from: data)))
  case "eligibility":
    output = try encoder.encode(decoder.decode([TierChange].self, from: data).map(eligibility))
  case "members":
    output = try encoder.encode(decisions(decoder.decode(DailyInput.self, from: data)))
  case "contacts":
    output = try encoder.encode(contacts(decoder.decode(ContactRequest.self, from: data)))
  case "departure":
    output = try encoder.encode(departure(decoder.decode(Departure.self, from: data)))
  default: exit(64)
  }
  FileHandle.standardOutput.write(output)
} catch let failure as CoreFailure {
  FileHandle.standardError.write(Data((failure.message + "\n").utf8))
  exit(65)
} catch {
  FileHandle.standardError.write(Data("회계 계산 입력 형식을 확인하세요.\n".utf8))
  exit(65)
}
