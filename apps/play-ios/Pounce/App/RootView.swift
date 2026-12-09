import SwiftUI

/// Switches on the route with a springy transition, and tells the app model about scene phase
/// changes (the room socket drops in the background and reconnects on return).
struct RootView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        ZStack {
            Palette.night.ignoresSafeArea()
            screen
                .id(routeKey)
                .transition(reduceMotion ? .opacity : .asymmetric(
                    insertion: .scale(scale: 0.9).combined(with: .opacity),
                    removal: .opacity))
        }
        .overlay {
            // A "you pick" pounce or a Messages link (§12.4), over whatever screen is up.
            if let pick = model.pick {
                PouncePickView(request: pick)
                    .id(pick.id)
                    .transition(.opacity)
            }
        }
        .animation(.easeOut(duration: 0.25).paced, value: model.pick)
        .overlay {
            // A Messages link that no longer works: say so in words.
            if model.expiredInviteShown {
                InviteCard(kind: .expired)
                    .transition(.opacity)
            } else if let token = model.offlineInvite {
                InviteCard(kind: .offline(token: token))
                    .transition(.opacity)
            }
        }
        .animation(.easeOut(duration: 0.25).paced, value: model.expiredInviteShown)
        .animation(.easeOut(duration: 0.25).paced, value: model.offlineInvite)
        .overlay {
            // First launch after an invite page copied the invite: offer to paste it (first-run funnel, part 2).
            if model.offersPasteInvite {
                PasteInviteCard()
                    .transition(.opacity)
            }
        }
        .animation(.easeOut(duration: 0.25).paced, value: model.offersPasteInvite)
        .overlay {
            // The plus (trophy room design §4): over Home or the trophy room.
            if model.inviteShown {
                InviteSheet()
                    .transition(.opacity)
            }
        }
        .animation(.easeOut(duration: 0.25).paced, value: model.inviteShown)
        .overlay {
            // The server no longer supports this version (app updates design §4.3): over everything.
            // Once the age is known: the screen's button depends on it, and the age screen needs no server.
            if let need = model.updates.required, model.ageRecord != nil {
                UpdateRequiredScreen(need: need)
                    .transition(.opacity)
            }
        }
        .animation(.easeOut(duration: 0.25).paced, value: model.updates.required)
        // A consent notification's tap (consent design D6): the Kittens panel on that kitten.
        .sheet(item: Binding(get: { model.kittensPanel }, set: { model.kittensPanel = $0 })) { request in
            KittensSheet(focus: request.focus)
        }
        // Pounce Pass purchase sheet (teens via Ask to Buy and adults; never kittens).
        .sheet(isPresented: Binding(get: { model.pass.sheetPresented }, set: { if !$0 { model.pass.dismissSheet() } })) {
            PassSheet()
                .environment(model)
                .presentationDetents([.large])
                .presentationDragIndicator(.visible)
                .presentationBackground(Palette.night)
        }
        .overlay {
            if model.pass.kittenCardPresented {
                KittenPassCard { model.pass.kittenCardPresented = false }
                    .transition(.opacity)
            }
        }
        .animation(.easeOut(duration: 0.25).paced, value: model.pass.kittenCardPresented)
        .animation(reduceMotion ? .easeInOut(duration: 0.2).paced : .spring(duration: 0.45, bounce: 0.3).paced, value: model.route)
        .onChange(of: scenePhase) { _, phase in model.scenePhaseChanged(phase) }
        .onAppear { Pace.applyToWindows() }
    }

    /// Re-creates the screen when the route's case changes (not for every associated value).
    private var routeKey: String {
        switch model.route {
        case .age: "age"
        case .pickCat: "pickCat"
        case .home: "home"
        case .us: "us"
        case .trophies: "trophies"
        case .dish: "dish"
        case .daily(let game): "daily-\(game)"
        case .join: "join"
        case .room(let code, _): "room-\(code)"
        }
    }

    @ViewBuilder private var screen: some View {
        switch model.route {
        case .age:
            AgeGateView()
        case .pickCat:
            PickCatView()
        case .home:
            HomeView()
        case .us:
            UsView()
        case .trophies:
            TrophyRoomView()
        case .dish:
            DishScreen()
        case .daily(let game):
            DailyPuzzleScreen(game: game)
        case .join:
            JoinView()
        case .room(let code, let intent):
            RoomContainer(code: code, intent: intent)
        }
    }
}
