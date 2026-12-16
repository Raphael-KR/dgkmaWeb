// macOS-only helper for the signed KakaoTalk application's own accessibility controls.
import AppKit
import ApplicationServices
import Foundation

struct Stop: Error { let reason: String; init(_ reason: String) { self.reason = reason } }
func requireOne(_ values: [AXUIElement], _ stage: String) throws -> AXUIElement {
    guard values.count == 1 else { throw Stop(stage + " candidates=" + String(values.count)) }
    return values[0]
}
func attr(_ e: AXUIElement, _ k: String) -> CFTypeRef? {
    var v: CFTypeRef?; return AXUIElementCopyAttributeValue(e,k as CFString,&v) == .success ? v : nil
}
func value(_ e: AXUIElement) -> String { attr(e,"AXValue") as? String ?? "" }
func role(_ e: AXUIElement) -> String { attr(e,"AXRole") as? String ?? "" }
func labels(_ e: AXUIElement) -> [String] {
    ["AXTitle","AXDescription","AXHelp","AXPlaceholderValue"].compactMap { attr(e,$0) as? String }
}
func elements(_ e: AXUIElement,_ k: String) -> [AXUIElement] { attr(e,k) as? [AXUIElement] ?? [] }
func firstElements(_ e:AXUIElement,_ k:String,_ count:Int) -> [AXUIElement] {
    var v:CFArray?
    guard AXUIElementCopyAttributeValues(e,k as CFString,0,count,&v) == .success else {return []}
    return v as? [AXUIElement] ?? []
}
func trace(_ stage:String) {
    if ProcessInfo.processInfo.environment["DGKMA_KAKAO_TRACE"]=="1" {
        FileHandle.standardError.write(Data((stage+"\n").utf8))
    }
}
func tree(_ roots: [AXUIElement], rows: Bool = false, maxNodes: Int = 240) -> [AXUIElement] {
    var list = roots, i = 0
    while i < list.count && list.count < maxNodes {
        let e=list[i]; i += 1
        if ["AXTable","AXOutline","AXList"].contains(role(e)) {
            if rows { list += firstElements(e,"AXVisibleRows",14) }
            continue
        }
        list += firstElements(e,"AXChildren",min(maxNodes-list.count,40))
    }
    return list
}
func named(_ list: [AXUIElement],_ names: [String],_ roles: [String]) -> [AXUIElement] {
    list.filter { e in roles.contains(role(e)) && labels(e).contains(where:names.contains) }
}
func press(_ e: AXUIElement,_ action: String = "AXPress") throws {
    guard AXUIElementPerformAction(e,action as CFString) == .success else { throw Stop("control_missing " + action) }
}
func actions(_ e:AXUIElement) -> [String] {
    var a:CFArray?
    guard AXUIElementCopyActionNames(e,&a) == .success else {return []}
    return a as? [String] ?? []
}
func setValue(_ e: AXUIElement,_ s: String) throws {
    guard AXUIElementSetAttributeValue(e,"AXValue" as CFString,s as CFString) == .success,
          value(e) == s else { throw Stop("field_value_unverified") }
}
func settleUI(_ n: Double = 0.22) { Thread.sleep(forTimeInterval:n) }
func waitFor(_ f: () -> [AXUIElement],_ stage: String) throws -> AXUIElement {
    for _ in 0..<12 { let found=f(); if !found.isEmpty { return try requireOne(found,stage) }; settleUI(0.12) }
    throw Stop(stage + " candidates=0")
}
func json(_ v:[String:Any]) throws { print(String(decoding:try JSONSerialization.data(withJSONObject:v),as:UTF8.self)) }
func go() throws {
    let command=CommandLine.arguments.dropFirst().first ?? ""
    let req = try JSONSerialization.jsonObject(with:FileHandle.standardInput.readDataToEndOfFile()) as? [String:Any] ?? [:]
    let officialTitle="동국한의동문회 권리회원방"
    guard req["groupTitle"] as? String == officialTitle else {throw Stop("room_unconfirmed")}
    let personal=["friend-search","direct-open","direct-state","direct-send"].contains(command)
    let title=personal ? (req["friendName"] as? String ?? "") : officialTitle
    guard !title.isEmpty else {throw Stop("candidate_missing name")}
    guard let session=CGSessionCopyCurrentDictionary() as? [String:Any],
          session["CGSSessionScreenIsLocked"] as? Bool != true else {throw Stop("screen_locked")}
    guard AXIsProcessTrusted(), let app=NSRunningApplication.runningApplications(withBundleIdentifier:"com.kakao.KakaoTalkMac").first else {throw Stop("app_or_accessibility_unavailable")}
    let ax=AXUIElementCreateApplication(app.processIdentifier)
    AXUIElementSetMessagingTimeout(ax,0.8)
    func windows() -> [AXUIElement] {elements(ax,"AXWindows")}
    func groupWindows() -> [AXUIElement] {windows().filter{attr($0,"AXTitle") as? String == title}}
    func mainWindow() throws -> AXUIElement {try requireOne(windows().filter{["카카오톡","KakaoTalk"].contains(attr($0,"AXTitle") as? String ?? "")},"main_window")}
    func targetRows(_ w:AXUIElement,_ label:String) -> [AXUIElement] {
        tree([w],rows:true,maxNodes:1100).filter { e in
            role(e)=="AXRow" && tree([e],maxNodes:36).contains{role($0)=="AXStaticText" && (value($0)==label || labels($0).contains(label))}
        }
    }
    func descendant(_ e:AXUIElement,of parent:AXUIElement) -> Bool {
        var next:AXUIElement?=e
        for _ in 0..<15 {
            guard let n=next else {return false}
            if CFEqual(n,parent) {return true}
            guard let p=attr(n,"AXParent"),CFGetTypeID(p)==AXUIElementGetTypeID() else {return false}
            next=unsafeDowncast(p,to:AXUIElement.self)
        }
        return false
    }
    func typeToField(_ text:String,_ window:AXUIElement,_ field:AXUIElement) throws {
        if ProcessInfo.processInfo.environment["DGKMA_KAKAO_TRACE"]=="1" {
            let activeWindow=attr(ax,"AXFocusedWindow")
            let activeField=attr(ax,"AXFocusedUIElement")
            let focusedRole=activeField.flatMap { CFGetTypeID($0)==AXUIElementGetTypeID() ? role(unsafeDowncast($0,to:AXUIElement.self)) : nil }
            trace("input active="+String(app.isActive)+" same_window="+String(activeWindow.map{CFEqual($0,window)} ?? false)+" focused_role="+(focusedRole ?? "none")+" same_field="+String(activeField.map{CFEqual($0,field)} ?? false))
        }
        guard !text.isEmpty, let win=attr(ax,"AXFocusedWindow"),CFEqual(win,window),
              let focus=attr(ax,"AXFocusedUIElement"),CFGetTypeID(focus)==AXUIElementGetTypeID(),
              descendant(unsafeDowncast(focus,to:AXUIElement.self),of:field) else {throw Stop("target_changed focus")}
        // Events address KakaoTalk alone. Split long text without splitting composed characters.
        for part in text.map(String.init) {
            let u=Array(part.utf16)
            for down in [true,false] {
                guard let e=CGEvent(keyboardEventSource:nil,virtualKey:0,keyDown:down) else {throw Stop("key_unavailable")}
                e.keyboardSetUnicodeString(stringLength:u.count,unicodeString:u);e.postToPid(app.processIdentifier)
            }
        }
        settleUI()
    }
    func clickExact(_ element:AXUIElement,_ window:AXUIElement,_ twice:Bool) throws {
        guard app.isActive,CGPreflightPostEventAccess(),let rawPos=attr(element,"AXPosition"),let rawSize=attr(element,"AXSize"),
              CFGetTypeID(rawPos)==AXValueGetTypeID(),CFGetTypeID(rawSize)==AXValueGetTypeID()
        else {throw Stop("selection_unverified frame")}
        var origin=CGPoint.zero,size=CGSize.zero
        guard AXValueGetValue(unsafeDowncast(rawPos,to:AXValue.self),.cgPoint,&origin),
              AXValueGetValue(unsafeDowncast(rawSize,to:AXValue.self),.cgSize,&size) else {throw Stop("selection_unverified position")}
        let p=CGPoint(x:origin.x+size.width/2,y:origin.y+size.height/2)
        var hit:AXUIElement?
        guard let front=attr(ax,"AXFocusedWindow"),CFEqual(front,window),
              AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(),Float(p.x),Float(p.y),&hit) == .success,
              let hit,descendant(hit,of:element) else {throw Stop("selection_unverified screen")}
        for click in 1...(twice ? 2 : 1) {
            guard NSWorkspace.shared.frontmostApplication?.processIdentifier==app.processIdentifier,
                  attr(ax,"AXFocusedWindow").map({CFEqual($0,window)})==true else {throw Stop("target_changed click")}
            for type in [CGEventType.leftMouseDown,.leftMouseUp] {
                guard let ev=CGEvent(mouseEventSource:nil,mouseType:type,mouseCursorPosition:p,mouseButton:.left) else {throw Stop("key_unavailable")}
                ev.setIntegerValueField(.mouseEventClickState,value:Int64(click));ev.post(tap:.cghidEventTap)
            }
            settleUI(0.05)
        }
    }
    // Post only to the Kakao process, after verifying the focused target and its window.
    func key(_ code:CGKeyCode,_ window:AXUIElement,_ field:AXUIElement? = nil) throws {
        guard let front=attr(ax,"AXFocusedWindow"), CFEqual(front,window) else {throw Stop("room_unconfirmed focus")}
        if let field { guard let f=attr(ax,"AXFocusedUIElement"),CFEqual(f,field) else {throw Stop("target_changed focus")} }
        for down in [true,false] {
            guard let ev=CGEvent(keyboardEventSource:nil,virtualKey:code,keyDown:down) else {throw Stop("key_unavailable")}
            ev.postToPid(app.processIdentifier)
        }
        settleUI()
    }
    func openGroup() throws -> AXUIElement {
        if !app.isActive {
            let activate=Process()
            activate.executableURL=URL(fileURLWithPath:"/usr/bin/open")
            activate.arguments=["-b","com.kakao.KakaoTalkMac"]
            try activate.run();activate.waitUntilExit();settleUI()
        }
        trace("looking_for_room")
        if !personal && !groupWindows().isEmpty {
            let group=try requireOne(groupWindows(),"group_window")
            try press(group,"AXRaise");return group
        }
        let main=try mainWindow()
        try press(main,"AXRaise");settleUI()
        if personal && attr(ax,"AXFocusedWindow").map({CFEqual($0,main)}) != true {
            _=AXUIElementSetAttributeValue(main,"AXMain" as CFString,kCFBooleanTrue)
            if app.isActive && attr(ax,"AXFocusedWindow").map({CFEqual($0,main)}) != true {
                for down in [true,false] {
                    guard let event=CGEvent(keyboardEventSource:nil,virtualKey:18,keyDown:down) else {throw Stop("key_unavailable")}
                    event.flags = .maskCommand; event.postToPid(app.processIdentifier)
                }
                settleUI()
            }
        }
        trace("selecting_chat_tab")
        let tabId=personal ? "friends" : "chatrooms"
        let chatTab=try requireOne(tree([main]).filter{role($0)=="AXButton" && attr($0,"AXIdentifier") as? String==tabId},"chat_tab")
        try press(chatTab);settleUI()
        func searchFields() -> [AXUIElement] {tree([main]).filter{e in
            role(e)=="AXTextField" && (!personal || ["이름으로 검색","Search by name"].contains(attr(e,"AXPlaceholderValue") as? String ?? ""))
        }}
        if searchFields().isEmpty {
            try press(try requireOne(named(tree([main]),["검색","Search"],["AXButton"]),"chat_search"))
        }
        let field=try waitFor(searchFields,"chat_search_field")
        trace("filtering_chats")
        guard AXUIElementSetAttributeValue(field,"AXFocused" as CFString,kCFBooleanTrue) == .success else {throw Stop("target_changed search")}
        if personal && attr(ax,"AXFocusedWindow").map({CFEqual($0,main)})==true &&
            attr(ax,"AXFocusedUIElement").map({CFGetTypeID($0)==AXUIElementGetTypeID() && descendant(unsafeDowncast($0,to:AXUIElement.self),of:field)}) != true {
            try clickExact(field,main,false);settleUI(0.1)
        }
        if personal && value(field) != title && AXUIElementSetAttributeValue(field,"AXValue" as CFString,title as CFString) == .success {
            if actions(field).contains("AXConfirm") {_=AXUIElementPerformAction(field,"AXConfirm" as CFString)}
            settleUI(0.45)
        }
        if value(field) != title || targetRows(main,title).isEmpty {
            if personal && !value(field).isEmpty {
                _=AXUIElementSetAttributeValue(field,"AXValue" as CFString,"" as CFString)
                settleUI(0.12)
            }
            if personal {
                _=AXUIElementSetAttributeValue(field,"AXFocused" as CFString,kCFBooleanTrue)
                if attr(ax,"AXFocusedUIElement").map({CFGetTypeID($0)==AXUIElementGetTypeID() && descendant(unsafeDowncast($0,to:AXUIElement.self),of:field)}) != true {
                    try clickExact(field,main,false);settleUI(0.15)
                }
            }
            let existing=value(field)
            if !existing.isEmpty {
                var range=CFRange(location:0,length:existing.utf16.count)
                guard let v=AXValueCreate(.cfRange,&range),AXUIElementSetAttributeValue(field,"AXSelectedTextRange" as CFString,v) == .success,
                      (attr(field,"AXSelectedText") as? String)==existing else {throw Stop("selection_unverified search")}
            }
            try typeToField(title,main,field)
        }
        guard value(field)==title else {throw Stop("selection_unverified search_text")}
        settleUI(0.5)
        trace("looking_for_exact_visible_row")
        let row=try requireOne(targetRows(main,title),"exact_group_search_row")
        if personal {
            // Follow the exact verified personal friend's profile. Never send to a matching search title alone.
            let card=try requireOne(tree([row]).filter{role($0)=="AXButton" && labels($0).contains(where:{$0.hasPrefix("프로필")})},"candidate_missing profile")
            if command=="friend-search" {return main}
            let focusBefore=attr(ax,"AXFocusedWindow")
            let windowsBefore=windows()
            if !actions(card).contains("AXPress") || AXUIElementPerformAction(card,"AXPress" as CFString) != .success {
                try clickExact(card,main,false)
            }
            settleUI()
            let chatNames=["1:1 채팅","1:1채팅","1:1 대화","1:1 Chat","1:1 채팅하기","채팅하기"]
            var described=false
            let profile=try waitFor({
                var roots=tree([row]).filter{role($0)=="AXPopover" || role($0)=="AXSheet"}
                roots += tree([main]).filter{e in ["AXPopover","AXSheet"].contains(role(e)) && !roots.contains(where:{CFEqual($0,e)})}
                let currentWindows=windows()
                let created=currentWindows.filter{w in !windowsBefore.contains(where:{CFEqual(w,$0)})}
                let namedWindows=currentWindows.filter{w in !CFEqual(w,main) && attr(w,"AXTitle") as? String==title}
                for w in namedWindows+(created.count==1 ? created:[]) where !roots.contains(where:{CFEqual($0,w)}) {roots.append(w)}
                if let raw=attr(ax,"AXFocusedWindow"),CFGetTypeID(raw)==AXUIElementGetTypeID(),!CFEqual(raw,main) {
                    let focused=unsafeDowncast(raw,to:AXUIElement.self)
                    let profileTitle=attr(focused,"AXTitle") as? String ?? ""
                    if (profileTitle==title || focusBefore.map({!CFEqual($0,focused)})==true) && !roots.contains(where:{CFEqual($0,focused)}) {roots.append(focused)}
                }
                let scoped=roots.filter { w in
                    let form=tree([w])
                    let hasName=form.contains{e in (role(e)=="AXStaticText" || role(e)=="AXTextField") && (value(e)==title || labels(e).contains(title))}
                    let chats=named(form,chatNames,["AXButton"])
                    if !described {trace("profile form="+String(form.count)+" exact_name="+String(hasName)+" buttons="+String(chats.count)+" chat_controls="+form.filter{role($0)=="AXButton"}.flatMap(labels).filter{$0.contains("채팅") || $0.contains("대화")}.prefix(5).joined(separator:","))}
                    return hasName && chats.count==1
                }
                if !described {trace("profile_roots="+String(roots.count)+" new_windows="+String(created.count)+" exact_titles="+String(namedWindows.count));described=true}
                return scoped
            },"candidate_missing personal_profile")
            let start=try requireOne(named(tree([profile]),chatNames,["AXButton"]),"direct_chat_button")
            if !actions(start).contains("AXPress") || AXUIElementPerformAction(start,"AXPress" as CFString) != .success {
                guard let raw=attr(ax,"AXFocusedWindow"),CFGetTypeID(raw)==AXUIElementGetTypeID() else {throw Stop("room_unconfirmed profile")}
                try clickExact(start,unsafeDowncast(raw,to:AXUIElement.self),false)
            }
        } else if actions(row).contains("AXOpen") {try press(row,"AXOpen")}
        else {
            let tables=tree([main]).filter{role($0)=="AXTable" && descendant(row,of:$0)}
            if let table=tables.first,
               AXUIElementSetAttributeValue(table,"AXSelectedRows" as CFString,[row] as CFArray) == .success,
               AXUIElementSetAttributeValue(table,"AXFocused" as CFString,kCFBooleanTrue) == .success,
               let focused=attr(ax,"AXFocusedUIElement"),CFEqual(focused,table),
               elements(table,"AXSelectedRows").count==1,CFEqual(elements(table,"AXSelectedRows")[0],row) {
                try key(36,main,table)
            } else {
                let texts=tree([row]).filter{role($0)=="AXStaticText" && value($0)==title}
                try clickExact(try requireOne(texts,"exact_room_label"),main,true)
            }
        }
        trace("checking_opened_room")
        if personal {
            let expected=req["roomTitle"] as? String ?? title
            return try waitFor({
                windows().filter{w in
                    [title,expected].contains(attr(w,"AXTitle") as? String ?? "") &&
                    attr(w,"AXIdentifier") as? String != "Main Window" &&
                    attr(ax,"AXFocusedWindow").map{CFEqual($0,w)} == true &&
                    tree([w]).contains{role($0)=="AXTextArea" && labels($0).contains("메시지 입력")}
                }
            },"room_unconfirmed direct")
        }
        return try waitFor(groupWindows,"group_window")
    }
    func identifiedDirectWindow() throws -> AXUIElement {
        let expected=req["roomTitle"] as? String ?? title
        return try requireOne(windows().filter{w in
            guard [title,expected].contains(attr(w,"AXTitle") as? String ?? ""),attr(w,"AXIdentifier") as? String != "Main Window" else {return false}
            let nodes=tree([w]);return nodes.contains{role($0)=="AXTextArea" && labels($0).contains("메시지 입력")} && nodes.contains{labels($0).contains("대화상대 2명")}
        },"room_unconfirmed open_direct")
    }
    if command=="direct-state" {
        let chat=try identifiedDirectWindow()
        let nodes=tree([chat]),body=req["body"] as? String ?? ""
        let input=try requireOne(nodes.filter{role($0)=="AXTextArea" && labels($0).contains("메시지 입력")},"composer")
        let send=named(nodes,["전송","보내기","Send"],["AXButton"])
        let ids=["AXChatID","AXChatId","AXChatRoomID","AXChatRoomId"].compactMap{k -> String? in
            let v=attr(chat,k);return (v as? String) ?? (v as? NSNumber)?.stringValue
        }
        var proved=Set(ids)
        if let tag=attr(chat,"AXIdentifier") as? String,let delimiter=tag.firstIndex(where:{ $0==":" || $0=="=" }),
           ["chatid","chatroomid"].contains(tag[..<delimiter].lowercased()) {proved.insert(String(tag[tag.index(after:delimiter)...]))}
        let identifier=proved.count==1 ? proved.first ?? "" : ""
        let valid=Int64(identifier).map{$0>0 && String($0)==identifier} ?? false
        try json(["status":"opened","roomId":valid ? identifier : "","composer":value(input).isEmpty ? "empty" : value(input)==body ? "approved" : "other",
                  "twoMembers":nodes.contains{labels($0).contains("대화상대 2명")},"sendButtons":send.count,
                  "sendEnabled":send.first.flatMap{(attr($0,"AXEnabled") as? NSNumber)?.boolValue} ?? false]);return
    }
    let groupWasOpen = !groupWindows().isEmpty
    let group:AXUIElement
    if command=="direct-send" && req["useOpenRoom"] as? Bool==true {
        let chat=try identifiedDirectWindow()
        if !app.isActive {
            let activate=Process();activate.executableURL=URL(fileURLWithPath:"/usr/bin/open");activate.arguments=["-b","com.kakao.KakaoTalkMac"]
            try activate.run();activate.waitUntilExit();settleUI()
        }
        try press(chat,"AXRaise");_=AXUIElementSetAttributeValue(chat,"AXMain" as CFString,kCFBooleanTrue);settleUI()
        guard attr(ax,"AXFocusedWindow").map({CFEqual($0,chat)})==true,CFEqual(try identifiedDirectWindow(),chat) else {throw Stop("room_unconfirmed focus")}
        group=chat
    } else {group=try openGroup()}
    func controls() -> [AXUIElement] {tree([group])}
    if personal {
        if command=="friend-search" {try json(["status":"exact_friend_found"]);return}
        if command=="direct-open" {try json(["status":"opened"]);return}
        let body=req["body"] as? String ?? ""
        let input=try requireOne(controls().filter{role($0)=="AXTextArea" && labels($0).contains("메시지 입력")},"composer")
        let resume=req["resumeDraft"] as? Bool==true
        guard !body.isEmpty,resume ? value(input)==body : value(input).isEmpty else {throw Stop("draft_not_empty")}
        _=AXUIElementSetAttributeValue(input,"AXFocused" as CFString,kCFBooleanTrue)
        if !resume {try setValue(input,body);settleUI(0.25)}
        guard let front=attr(ax,"AXFocusedWindow"),CFEqual(front,group),value(input)==body else {throw Stop("room_unconfirmed composer")}
        let button=try requireOne(named(controls(),["전송","보내기","Send"],["AXButton"]),"send_button")
        guard (attr(button,"AXEnabled") as? NSNumber)?.boolValue==true else {throw Stop("control_missing enabled_send")}
        FileHandle.standardError.write(Data("write_submitting\n".utf8))
        try clickExact(button,group,false)
        for _ in 0..<12 {if value(input).isEmpty {break};settleUI(0.12)}
        try json(["status":value(input).isEmpty ? "submitted" : "unconfirmed","draft":value(input)==body ? "approved" : value(input).isEmpty ? "empty" : "other"]);return
    }
    func groupMenuItems() -> [AXUIElement] {
        let roots=firstElements(ax,"AXChildren",45).filter{role($0)=="AXMenu"}
        return (tree(roots)+controls()).filter{role($0)=="AXMenuItem"}
    }
    // Only the manual command opens the owner-only team settings. The incomplete
    // displayMemberIds cache cannot prove absence. Never use the room's exit menu.
    if command=="departure-lookup" || command=="departure-remove" {
        let remove=command=="departure-remove"
        guard let name=req["friendName"] as? String, let search=req["searchName"] as? String,
              !search.isEmpty, name.hasSuffix("기 "+search),
              let expectedID=req["groupId"] as? String, Int64(expectedID) != nil,
              groupWindows().count==1, groupMenuItems().isEmpty,
              !controls().contains(where:{["AXSheet","AXPopover"].contains(role($0))})
        else {throw Stop("room_unconfirmed departure")}
        for key in ["AXChatID","AXChatId","AXChatRoomID","AXChatRoomId"] {
            let raw=attr(group,key)
            if let id=(raw as? String) ?? (raw as? NSNumber)?.stringValue,
               Int64(id) != nil, id != expectedID {throw Stop("room_unconfirmed group_id")}
        }
        func closeWindow(_ w:AXUIElement) -> Bool {
            if !windows().contains(where:{CFEqual($0,w)}) {return true}
            let win=tree([w])
            if win.contains(where:{role($0)=="AXSheet" || (role($0)=="AXTextArea" && !value($0).isEmpty)}) {return false}
            let buttons=win.filter{role($0)=="AXButton" && attr($0,"AXSubrole") as? String=="AXCloseButton"}
            guard buttons.count==1,descendant(buttons[0],of:w) else {return false}
            try? press(buttons[0]);settleUI()
            return !windows().contains(where:{CFEqual($0,w)})
        }
        var openedSettings:AXUIElement?
        func cleanUp() -> Bool {
            if let sw=openedSettings,!closeWindow(sw) {return false}
            return groupWasOpen || closeWindow(group)
        }
        var cleaned=false
        defer {if !cleaned {_=cleanUp()}}
        func memberCount() throws -> Int {
            let counts=controls().flatMap(labels).compactMap { text -> Int? in
                guard text.hasPrefix("대화상대 "),text.hasSuffix("명") else {return nil}
                return Int(text.dropFirst("대화상대 ".count).dropLast().replacingOccurrences(of:",",with:""))
            }
            guard Set(counts).count==1,let n=counts.first,n>0 else {throw Stop("room_unconfirmed count")}
            return n
        }
        let before=try memberCount()
        if remove {
            guard req["expectedCount"] as? Int==before,req["acceptHistoryLoss"] as? Bool==true,
                  (req["approval"] as? String)?.range(of:"^[0-9a-f]{64}$",options:.regularExpression) != nil,
                  ProcessInfo.processInfo.environment["DGKMA_AUTOMATION_APP"] != "1",
                  ProcessInfo.processInfo.environment["DGKMA_KAKAO_MCP_ONLY"] != "1"
            else {throw Stop("target_changed approval_or_count")}
        }
        func settingsText(_ win:AXUIElement,_ text:String) -> Bool {
            tree([win],maxNodes:550).contains{role($0)=="AXStaticText" && value($0)==text}
        }
        let previous=windows()
        guard !previous.contains(where:{labels($0).contains("Window") && settingsText($0,"채팅방 설정")})
        else {throw Stop("window_missing close_existing_settings_first")}
        let menu=try requireOne(named(controls(),["메뉴"],["AXButton"]),"room_menu")
        try clickExact(menu,group,false);settleUI(0.42)
        guard groupMenuItems().contains(where:{labels($0).contains("팀데이터 바로가기")}) else {throw Stop("room_unconfirmed team")}
        try press(try requireOne(named(groupMenuItems(),["채팅방 설정"],["AXMenuItem"]),"room_settings"))
        let sw=try waitFor({
            windows().filter{w in !previous.contains(where:{CFEqual(w,$0)}) && settingsText(w,"채팅방 설정") &&
                settingsText(w,"팀채팅방 정보") && settingsText(w,title)}
        },"team_settings")
        openedSettings=sw
        func focused(_ other:AXUIElement?=nil)->Bool {
            guard let front=attr(ax,"AXFocusedWindow"),app.isActive,groupWindows().count==1 else {return false}
            return CFEqual(front,sw) || (other.map{CFEqual(front,$0)} ?? false)
        }
        guard focused(),settingsText(sw,"내가 만든 채팅방이에요.") else {throw Stop("room_unconfirmed owner")}
        let tabs=tree([sw]).filter{role($0)=="AXButton" && attr($0,"AXIdentifier") as? String=="_NS:120"}
        try press(try requireOne(tabs,"member_tab"));settleUI(0.55)
        guard focused(),settingsText(sw,"멤버 관리"),settingsText(sw,"멤버 "+String(before))
        else {throw Stop("target_changed members")}
        let field=try requireOne(named(tree([sw]),["이름으로 검색"],["AXTextField"]),"member_search")
        let table=try requireOne(tree([sw]).filter{role($0)=="AXTable"},"member_table")
        guard value(field).isEmpty,elements(table,"AXRows").count==before else {throw Stop("selection_unverified initial")}
        _=AXUIElementSetAttributeValue(field,"AXFocused" as CFString,kCFBooleanTrue);settleUI()
        try typeToField(search,sw,field);settleUI(0.68)
        func exactMatches() throws -> Int {
            guard focused(),value(field)==search else {throw Stop("target_changed search")}
            let total=elements(table,"AXRows").count
            let visible=firstElements(table,"AXVisibleRows",2).count
            guard total<=1,total==visible,settingsText(sw,"검색 결과 "+String(total)),targetRows(sw,name).count==total
            else {throw Stop("selection_unverified member count="+String(total))}
            return total
        }
        let found=try exactMatches()
        if remove {
            guard found==1,try memberCount()==before else {throw Stop("target_changed roster")}
            let row=try requireOne(targetRows(sw,name),"one_member")
            let btn=try requireOne(named(tree([row]),["내보내기"],["AXButton"]),"remove_member")
            guard descendant(row,of:table),descendant(btn,of:row),attr(btn,"AXEnabled") as? Bool==true,focused()
            else {throw Stop("selection_unverified row")}
            try press(btn);settleUI(0.6)
            let sheet=try requireOne(tree([sw]).filter{role($0)=="AXSheet"},"kick_dialog")
            let dialog=tree([sheet])
            let body=dialog.filter{role($0)=="AXStaticText"}.map(value)
            let prompt=name+"님을 내보내겠습니까? 멤버를 내보내면 팀채팅방의 모든 정보를 멤버에게서 완전히 삭제합니다."
            var submitted=false
            defer {
                if !submitted && focused(sheet) {
                    let cancel=named(dialog,["취소"],["AXButton"])
                    if cancel.count==1 {try? press(cancel[0]);settleUI()}
                }
            }
            let ok=try requireOne(named(dialog,["확인"],["AXButton"]),"confirm")
            guard body.count==2,body.contains("멤버 내보내기"),body.contains(prompt),
                  dialog.filter({role($0)=="AXButton"}).count==2,named(dialog,["취소"],["AXButton"]).count==1,
                  !dialog.contains(where:{["AXCheckBox","AXRadioButton","AXTextField"].contains(role($0))}),
                  focused(sheet),descendant(sheet,of:sw),descendant(ok,of:sheet),attr(ok,"AXEnabled") as? Bool==true,
                  try memberCount()==before,
                  let session=CGSessionCopyCurrentDictionary() as? [String:Any],
                  session["CGSSessionScreenIsLocked"] as? Bool != true
            else {throw Stop("target_changed removal_dialog")}
            FileHandle.standardError.write(Data("write_submitting\n".utf8))
            submitted=true
            try press(ok);settleUI(1.5)
            guard !tree([sw]).contains(where:{role($0)=="AXSheet"}) else {throw Stop("selection_unverified result")}
        }
        let after=try memberCount()
        let matches=try exactMatches()
        cleaned=cleanUp()
        try json(["status":remove ? "submitted":"lookup","before":before,"after":after,
                  "matches":matches,"cleaned":cleaned]);return
    }
    if command=="probe" {
        try json(["status":"room_open","controls":controls().filter{["AXButton","AXMenuButton","AXPopUpButton","AXTextArea"].contains(role($0))}.flatMap(labels),
                  "inviteControls":(controls()+groupMenuItems()).filter{e in labels(e).contains(where:{$0.contains("초대") || $0.contains("메뉴") || $0.hasPrefix("대화상대")})}.map{[role($0),labels($0).joined(separator:" "),actions($0).joined(separator:" ")]}])
        return
    }
    let actionButtons=["AXButton","AXMenuItem","AXMenuButton","AXPopUpButton"]
    if command=="member-lookup" {
        let name=req["friendName"] as? String ?? ""
        guard !name.isEmpty else {throw Stop("candidate_missing name")}
        let button=try requireOne(controls().filter{e in role(e)=="AXButton" && labels(e).contains{
            $0.range(of:"^대화상대 [0-9,]+명$",options:.regularExpression) != nil
        }},"member_button")
        func anchoredPanels() -> [AXUIElement] {tree([button]).filter{role($0)=="AXPopover" || role($0)=="AXSheet"}}
        let wasOpen = !anchoredPanels().isEmpty
        if !wasOpen {try press(button);settleUI()}
        defer {if !wasOpen && !anchoredPanels().isEmpty {_=AXUIElementPerformAction(button,"AXPress" as CFString)}}
        let panels=anchoredPanels()
        if panels.isEmpty {
            let roles=tree([button]).map(role)
            trace("member_button_children "+roles.joined(separator:",")+" group_popovers="+String(controls().filter{role($0)=="AXPopover"}.count))
        }
        let panel=try requireOne(panels,"member_panel")
        func memberControls() -> [AXUIElement] {tree([panel],maxNodes:750)}
        func fields() -> [AXUIElement] {memberControls().filter{role($0)=="AXTextField"}}
        if fields().isEmpty {
            let searchButtons=named(memberControls(),["검색","대화상대 검색","이름으로 검색","Search"],["AXButton"])
            if searchButtons.count==1 {try press(searchButtons[0]);settleUI()}
        }
        let permitted=["검색","대화상대 검색","이름으로 검색","대화상대","친구 검색","멤버 검색","Search","초대","멤버","대화상대 초대하기"]
        trace("member_panel fields="+String(fields().count)+" tables="+String(memberControls().filter{["AXTable","AXList","AXOutline"].contains(role($0))}.count)+" controls="+memberControls().flatMap(labels).filter{permitted.contains($0)}.joined(separator:","))
        let field=try requireOne(fields(),"member_search")
        let originalFilter=value(field)
        defer {if value(field)==name {_=AXUIElementSetAttributeValue(field,"AXValue" as CFString,originalFilter as CFString)}}
        try setValue(field,name);settleUI(0.4)
        let rows=targetRows(panel,name)
        guard rows.count<=1 else {throw Stop("selection_unverified duplicate_member")}
        guard let row=rows.first else {try json(["status":"unconfirmed"]);return}
        let pending=["초대 중","초대중","초대 대기","초대 수락","미참여","참여 대기","가입 대기","Invited","Pending"]
        let rowText=tree([row]).flatMap{labels($0)+[value($0)]}
        let waiting=rowText.contains{v in pending.contains(where:v.contains)}
        trace("member_match pending="+String(waiting)+" row_roles="+tree([row]).map(role).joined(separator:","))
        try json(["status":waiting ? "invitation_pending" : "member_in_current_roster"]);return
    }
    func invitationButtons(_ nodes:[AXUIElement]) -> [AXUIElement] {
        nodes.filter{e in actionButtons.contains(role(e)) && labels(e).contains{l in
            let compact=l.replacingOccurrences(of:" ",with:"").replacingOccurrences(of:"…",with:"").replacingOccurrences(of:"...",with:"")
            return ["대화상대초대","대화상대초대하기","친구초대","멤버초대","멤버초대하기","팀원초대","채팅방초대","초대하기","InviteMembers","InviteFriends"].contains(compact)
        }}
    }
    if ["open-invite","close-invite","candidate","prepare-invite","invite"].contains(command) {
        let dialogs=["대화상대 초대","대화 상대 초대","친구 선택","대화상대 선택","친구 초대","멤버 초대","팀원 초대","팀채팅 멤버 초대","Invite Friends","Invite Members"]
        let initialWindows=windows()
        var openedHere=false
        func newFocusedPicker() -> AXUIElement? {
            guard openedHere,let focus=attr(ax,"AXFocusedWindow"),CFGetTypeID(focus)==AXUIElementGetTypeID() else {return nil}
            let w=unsafeDowncast(focus,to:AXUIElement.self)
            return initialWindows.contains(where:{CFEqual($0,w)}) ? nil : w
        }
        func looksLikePicker(_ w:AXUIElement) -> Bool {
            let nodes=tree([w])
            return nodes.contains{role($0)=="AXTextField"} &&
                nodes.contains{e in (labels(e)+[value(e)]).contains(where:{dialogs.contains($0) || $0.contains("초대할") || $0.contains("대화상대 선택")})} &&
                !named(nodes,["취소","Cancel"],actionButtons).isEmpty
        }
        func inviteDialogs() -> [AXUIElement] {
            let sheets=controls().filter{role($0)=="AXSheet" && looksLikePicker($0)}
            if !sheets.isEmpty {return sheets}
            guard openedHere else {return []}
            if looksLikePicker(group) {return [group]}
            if let w=newFocusedPicker(),looksLikePicker(w) {return [w]}
            return []
        }
        if inviteDialogs().isEmpty {
            if command=="close-invite" {try json(["status":"closed"]);return}
            var buttons=invitationButtons(groupMenuItems())
            if buttons.isEmpty {buttons=invitationButtons(controls())}
            if buttons.isEmpty {
                let participantButtons=controls().filter{e in role(e)=="AXButton" && labels(e).contains(where:{$0.hasPrefix("대화상대 ")})}
                if let members=participantButtons.first,participantButtons.count==1 {
                    trace("opening_participant_list")
                    _=AXUIElementPerformAction(members,"AXPress" as CFString);settleUI()
                    let panel=controls()+tree(firstElements(ax,"AXChildren",35).filter{["AXPopover","AXMenu"].contains(role($0))})
                    buttons=invitationButtons(panel)
                    if buttons.isEmpty {
                        let hints=panel.filter{actionButtons.contains(role($0))}.flatMap(labels).filter{$0.contains("초대") || $0.contains("추가")}
                        trace("participant_actions "+hints.joined(separator:" | "))
                    }
                }
                if buttons.isEmpty {
                    let menu=try requireOne(named(controls(),["메뉴","채팅방 메뉴","더보기","Chatroom Menu","More"],actionButtons),"room_menu")
                    trace("opening_group_menu")
                    let action=actions(menu).contains("AXShowMenu") ? "AXShowMenu" : "AXPress"
                    _=AXUIElementPerformAction(menu,action as CFString);settleUI()
                    buttons=invitationButtons(groupMenuItems())
                    if buttons.isEmpty {trace("room_menu_items "+groupMenuItems().compactMap{attr($0,"AXTitle") as? String}.filter{$0.contains("초대") || $0.contains("상대") || $0.contains("멤버")}.joined(separator:" | "))}
                }
            }
            trace("opening_invitation_picker")
            let button=try requireOne(buttons,"open_invite")
            trace("invitation_action "+labels(button).joined(separator:" ")+" "+actions(button).joined(separator:" "))
            openedHere=true
            _=AXUIElementPerformAction(button,"AXPress" as CFString);settleUI()
            if let w=newFocusedPicker() {
                trace("new_picker_controls "+tree([w]).filter{e in ["AXButton","AXTextField","AXStaticText"].contains(role(e))}.flatMap{e in labels(e)+[value(e)]}.filter{s in ["취소","확인","초대","친구","검색","대화상대"].contains(where:s.contains)}.prefix(16).joined(separator:" | "))
            }
        }
        let dialog=try waitFor(inviteDialogs,"invite_dialog")
        if !openedHere && ["prepare-invite","invite"].contains(command) {throw Stop("selection_unverified existing_dialog")}
        let cancel=named(tree([dialog]),["취소","Cancel"],actionButtons)
        var submitted=false
        defer {if openedHere && !submitted && cancel.count==1 {_=AXUIElementPerformAction(cancel[0],"AXPress" as CFString)}}
        if command=="close-invite" {
            try press(try requireOne(cancel,"cancel_picker"));submitted=true
            try json(["status":"closed"]);return
        }
        if command=="open-invite" {
            try press(try requireOne(cancel,"cancel_picker"));submitted=true
            try json(["status":"invite_picker_verified","closed":true]);return
        }
        let name=req["friendName"] as? String ?? ""
        guard !name.isEmpty else {throw Stop("candidate_missing name")}
        let search=try requireOne(tree([dialog]).filter{role($0)=="AXTextField"},"invite_search")
        try setValue(search,name);settleUI(0.45)
        let row=try requireOne(targetRows(dialog,name),"candidate_missing")
        let choices=tree([row]), flags=choices.flatMap{labels($0)+[value($0)]}
        if flags.contains(where:{["참여 중","이미 참여 중","참여중인 멤버","이미 참여한 멤버"].contains($0)}) {
            try json(["status":"already_in_group"]);return
        }
        let boxes=choices.filter{role($0)=="AXCheckBox" || role($0)=="AXRadioButton"}
        if command=="candidate" {
            trace("exact_choice "+choices.map{role($0)+" enabled="+String((attr($0,"AXEnabled") as? NSNumber)?.intValue ?? -1)}.joined(separator:","))
            guard (attr(row,"AXEnabled") as? NSNumber)?.boolValue != false,
                  boxes.count==1,(attr(boxes[0],"AXEnabled") as? NSNumber)?.boolValue == true,
                  (attr(boxes[0],"AXValue") as? NSNumber)?.intValue == 0 else {throw Stop("selection_unverified availability")}
            try json(["status":"invitable"]);return
        }
        // A second contact already selected in the picker must never be invited incidentally.
        func checkedBoxes() -> [AXUIElement] {tree([dialog],rows:true,maxNodes:900).filter{role($0)=="AXCheckBox" && (attr($0,"AXValue") as? NSNumber)?.intValue==1}}
        guard checkedBoxes().isEmpty else {throw Stop("selection_unverified before")}
        let labelsForSubmit=["초대","확인","Invite","OK"]
        let confirm=try requireOne(named(tree([dialog]),labelsForSubmit,actionButtons),"invite_confirm")
        // A disabled submit button and no checked contacts establish an empty initial selection.
        guard (attr(confirm,"AXEnabled") as? NSNumber)?.boolValue == false else {throw Stop("selection_unverified initial_submit")}
        if boxes.count==1 {
            try press(boxes[0]);settleUI()
            guard let selected=try? requireOne(checkedBoxes(),"selected_friend"),CFEqual(selected,boxes[0]) else {throw Stop("selection_unverified after")}
        } else {
            let label=try requireOne(choices.filter{role($0)=="AXStaticText" && value($0)==name},"candidate_missing exact_label")
            try clickExact(label,dialog,false);settleUI()
        }
        let popovers=tree([dialog]).filter{role($0)=="AXPopover" && descendant(confirm,of:$0) && descendant(search,of:$0)}
        guard popovers.count<=1 else {throw Stop("selection_unverified picker")}
        let selection=tree([popovers.first ?? dialog])
        let counts=["대화상대 선택 1","1명 선택","1 selected","선택 1명"]
        guard (attr(confirm,"AXEnabled") as? NSNumber)?.boolValue==true,
              selection.contains(where:{e in (labels(e)+[value(e)]).contains(where:counts.contains)}) else {throw Stop("selection_unverified count")}
        // The custom picker also shows the selected friend's exact name outside its
        // search input and result table. The table is intentionally not traversed here.
        guard boxes.count==1 || selection.contains(where:{e in role(e)=="AXStaticText" && value(e)==name}) else {throw Stop("selection_unverified selected_name")}
        if command=="prepare-invite" {try json(["status":"invitable"]);return}
        guard let focused=attr(ax,"AXFocusedWindow"),CFGetTypeID(focused)==AXUIElementGetTypeID() else {throw Stop("room_unconfirmed picker")}
        let focusedWindow=unsafeDowncast(focused,to:AXUIElement.self)
        guard descendant(confirm,of:focusedWindow),CFEqual(dialog,focusedWindow) || descendant(dialog,of:focusedWindow) else {throw Stop("selection_unverified picker_focus")}
        FileHandle.standardError.write(Data("write_submitting\n".utf8))
        submitted=true
        try clickExact(confirm,focusedWindow,false);try json(["status":"submitted"]);return
    }
    if ["mention-probe","mention-choice-preview","welcome-preview","welcome"].contains(command) {
        let input=try requireOne(controls().filter{role($0)=="AXTextArea" && labels($0).contains("메시지 입력")},"composer")
        guard value(input).isEmpty else {throw Stop("draft_not_empty")}
        guard AXUIElementSetAttributeValue(input,"AXFocused" as CFString,kCFBooleanTrue) == .success else {throw Stop("target_changed focus")}
        var owned="",submitted=false,automaticSpace=false
        var tokens:[(location:Int,text:String,name:String,id:String)]=[]
        func focused() -> Bool {attr(ax,"AXFocusedWindow").map{CFEqual($0,group)}==true && attr(ax,"AXFocusedUIElement").map{CFEqual($0,input)}==true}
        defer {
            if !submitted && !owned.isEmpty && value(input)==owned && focused() {
                _=AXUIElementSetAttributeValue(input,"AXValue" as CFString,"" as CFString)
            }
        }
        func lists() -> [AXUIElement] {controls().filter{["AXTable","AXList","AXPopover","AXOutline"].contains(role($0))}}
        if command=="mention-probe" {
            let before=lists()
            try typeToField("@",group,input);owned=value(input)
            guard owned=="@" else {throw Stop("mention_unverified trigger")}
            let added=lists().filter{e in !before.contains(where:{CFEqual($0,e)})}
            try key(51,group,input)
            guard value(input).isEmpty else {throw Stop("draft_cleanup_unverified")}
            try json(["status":"mention_triggered","list":!added.isEmpty,"draftCleared":true]);return
        }
        // Replace just the selection at the end. This preserves prior mention attachments
        // and inserts line breaks as text, without using Return in a live chat.
        func appendPlain(_ text:String) throws {
            if text.isEmpty && !automaticSpace {return}
            guard value(input)==owned,focused() else {throw Stop("target_changed composer")}
            let base=automaticSpace ? String(owned.dropLast()) : owned
            var range=CFRange(location:base.utf16.count,length:automaticSpace ? 1:0)
            guard let r=AXValueCreate(.cfRange,&range),
                  AXUIElementSetAttributeValue(input,"AXSelectedTextRange" as CFString,r) == .success,
                  (attr(input,"AXSelectedText") as? String ?? "")==(automaticSpace ? " " : ""),
                  AXUIElementSetAttributeValue(input,"AXSelectedText" as CFString,text as CFString) == .success
            else {throw Stop("mention_unverified plain_insertion")}
            settleUI(0.07)
            guard value(input)==base+text else {throw Stop("mention_unverified plain_text")}
            owned=base+text;automaticSpace=false
        }
        func hasToken(_ loc:Int,_ text:String,_ id:String) -> Bool {
            var range=CFRange(location:loc,length:text.utf16.count),raw:CFTypeRef?
            guard let r=AXValueCreate(.cfRange,&range),AXUIElementCopyParameterizedAttributeValue(input,"AXAttributedStringForRange" as CFString,r,&raw) == .success,
                  let rich=raw as? NSAttributedString,rich.length>0 else {return false}
            var found=false,wrongId=false
            rich.enumerateAttributes(in:NSRange(location:0,length:rich.length)) {attrs,_,_ in
                for (key,v) in attrs {
                    let k=key.rawValue.lowercased()
                    if k.contains("attachment") && text=="\u{fffc}" {found=true}
                    if k.contains("mention") {
                        if let n=v as? String,Int64(n) != nil,!id.isEmpty,n != id {wrongId=true}
                        else if String(describing:v) != "false" && String(describing:v) != "0" {found=true}
                    }
                }
            }
            return found && !wrongId
        }
        func choose(_ name:String,_ needle:String,_ id:String) throws {
            guard !needle.isEmpty,name.contains(needle),!name.contains("\n"),!needle.contains("\n"),!automaticSpace,
                  focused(),value(input)==owned else {throw Stop("mention_unverified name")}
            let base=owned,prior=lists()
            try typeToField("@",group,input)
            guard value(input)==base+"@" else {throw Stop("mention_unverified trigger")}
            owned=base+"@"
            try typeToField(needle,group,input)
            guard value(input)==base+"@"+needle else {throw Stop("mention_unverified query")}
            owned=base+"@"+needle
            func matchingRows() -> [AXUIElement] {
                let added=lists().filter{e in !prior.contains(where:{CFEqual($0,e)})}
                var found=[AXUIElement]()
                for row in added.flatMap({targetRows($0,name)}) where !found.contains(where:{CFEqual($0,row)}) {found.append(row)}
                return found
            }
            let row=try waitFor(matchingRows,"mention_unverified exact_choice")
            let label=try requireOne(tree([row]).filter{role($0)=="AXStaticText" && (labels($0)+[value($0)]).contains(name)},"mention_unverified exact_label")
            try clickExact(label,group,false);settleUI()
            let actual=value(input)
            guard actual.hasPrefix(base) else {throw Stop("mention_unverified changed_prefix")}
            let suffix=String(actual.dropFirst(base.count))
            let raw=suffix.hasSuffix(" ") ? String(suffix.dropLast()) : suffix
            guard raw=="\u{fffc}" || raw=="@"+name else {throw Stop("mention_unverified choice_text")}
            owned=actual;automaticSpace=suffix.hasSuffix(" ")
            let at=base.utf16.count
            guard hasToken(at,raw,id) else {throw Stop("mention_unverified attachment")}
            tokens.append((at,raw,name,id))
        }
        if command=="mention-choice-preview" {
            try choose(req["friendName"] as? String ?? "",req["searchName"] as? String ?? "","")
            try appendPlain(",\n")
            guard tokens.allSatisfy({hasToken($0.location,$0.text,$0.id)}) else {throw Stop("mention_unverified edited_token")}
            try setValue(input,"")
            try json(["status":"mention_choice_verified","draftCleared":value(input).isEmpty]);return
        }
        let body=req["body"] as? String ?? "",names=req["names"] as? [String] ?? [],ids=req["friendIds"] as? [String] ?? []
        guard !names.isEmpty,names.count==Set(names).count,ids.count==names.count,Set(ids).count==ids.count,
              ids.allSatisfy({Int64($0).map{$0>0}==true}) else {throw Stop("mention_unverified targets")}
        var rest=body[...]
        for (i,name) in names.enumerated() {
            guard !name.isEmpty,let part=rest.range(of:"@"+name) else {throw Stop("mention_unverified body")}
            try appendPlain(String(rest[..<part.lowerBound]))
            let words=name.split(separator:" ")
            let needle=words.firstIndex(of:"정회원").flatMap{$0>0 ? String(words[$0-1]):nil} ?? name
            try choose(name,needle,ids[i]);rest=rest[part.upperBound...]
        }
        try appendPlain(String(rest))
        let rendered=NSMutableString(string:owned)
        for t in tokens.reversed() {
            guard hasToken(t.location,t.text,t.id) else {throw Stop("mention_unverified final_attachment")}
            rendered.replaceCharacters(in:NSRange(location:t.location,length:t.text.utf16.count),with:"@"+t.name)
        }
        guard (rendered as String)==body,value(input)==owned,focused() else {throw Stop("mention_unverified final_body")}
        if command=="welcome-preview" {
            try setValue(input,"")
            try json(["status":"welcome_preview_verified","mentions":tokens.count,"draftCleared":value(input).isEmpty]);return
        }
        let button=try requireOne(named(controls(),["전송","보내기","Send"],["AXButton"]),"send_button")
        guard (attr(button,"AXEnabled") as? NSNumber)?.boolValue==true else {throw Stop("control_missing enabled_send")}
        FileHandle.standardError.write(Data("write_submitting\n".utf8))
        submitted=true
        try clickExact(button,group,false);settleUI()
        try json(["status":value(input).isEmpty ? "submitted" : "unconfirmed"]);return
    }
    throw Stop("unknown_command")
}
do {try go()} catch {
    let reason=(error as? Stop)?.reason ?? "invalid_input"
    FileHandle.standardError.write(Data((reason+"\n").utf8)); exit(1)
}
