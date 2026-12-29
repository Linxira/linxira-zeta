// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

const (
	// BoardView is the native block view id for the Zeta Server project board.
	BoardView = "board"
	// CalendarView is the native block view id for the project calendar.
	CalendarView = "calendar"
)

// BoardMeta returns the metadata for a new Board block.
func BoardMeta() map[string]any {
	return map[string]any{"view": BoardView}
}

// CalendarMeta returns the metadata for a new Calendar block.
func CalendarMeta() map[string]any {
	return map[string]any{"view": CalendarView}
}

type boardCard struct {
	ID       string   `json:"id"`
	Title    string   `json:"title"`
	Column   string   `json:"column"`
	Tags     []string `json:"tags"`
	Assignee string   `json:"assignee"`
	Due      *string  `json:"due"`
	Body     string   `json:"body"`
	File     string   `json:"file"`
}

type boardWarning struct {
	File   string `json:"file"`
	Reason string `json:"reason"`
}

type boardListResponse struct {
	Cwd      string         `json:"cwd"`
	Cards    []boardCard    `json:"cards"`
	Warnings []boardWarning `json:"warnings"`
}

type boardViewState struct {
	mu       sync.Mutex
	rev      *ui.Signal[int]
	scrolls  map[string]*ui.ScrollState
	cwd      string
	cards    []boardCard
	warnings []boardWarning
	loadedAt time.Time
	loading  bool
	offline  bool
	err      string
	seq      uint64
}

type boardViewKey struct {
	app     *App
	blockID string
}

var boardViewStates sync.Map // boardViewKey -> *boardViewState

func (a *App) boardState(block *wavesrv.Block) *boardViewState {
	blockID := ""
	if block != nil {
		blockID = block.OID
	}
	key := boardViewKey{app: a, blockID: blockID}
	if value, ok := boardViewStates.Load(key); ok {
		return value.(*boardViewState)
	}
	state := &boardViewState{rev: ui.NewSignal(0)}
	actual, _ := boardViewStates.LoadOrStore(key, state)
	return actual.(*boardViewState)
}

type boardSnapshot struct {
	Cwd      string
	Cards    []boardCard
	Warnings []boardWarning
	Loaded   bool
	Loading  bool
	Offline  bool
	Err      string
}

func (st *boardViewState) scrollFor(key string) *ui.ScrollState {
	st.mu.Lock()
	defer st.mu.Unlock()
	if st.scrolls == nil {
		st.scrolls = make(map[string]*ui.ScrollState)
	}
	state := st.scrolls[key]
	if state == nil {
		state = ui.NewScrollState()
		st.scrolls[key] = state
	}
	return state
}

func (st *boardViewState) columnScroll(column string) *ui.ScrollState {
	return st.scrollFor("column:" + column)
}

func (st *boardViewState) horizontalScroll() *ui.ScrollState {
	return st.scrollFor("horizontal")
}

func (st *boardViewState) snapshot() boardSnapshot {
	st.mu.Lock()
	defer st.mu.Unlock()
	return boardSnapshot{
		Cwd:      st.cwd,
		Cards:    append([]boardCard(nil), st.cards...),
		Warnings: append([]boardWarning(nil), st.warnings...),
		Loaded:   !st.loadedAt.IsZero(),
		Loading:  st.loading,
		Offline:  st.offline,
		Err:      st.err,
	}
}

func (a *App) bumpBoardRevision(st *boardViewState) {
	a.post(func() {
		st.rev.Set(st.rev.Peek() + 1)
	})
}

func boardCwdForBlock(a *App, snap *wavesrv.Snapshot, block *wavesrv.Block) string {
	if block != nil && block.Meta != nil {
		if raw, ok := block.Meta["cwd"].(string); ok {
			raw = strings.TrimSpace(raw)
			if raw != "" && filepath.IsAbs(raw) {
				return filepath.Clean(raw)
			}
		}
	}
	if a != nil && snap != nil {
		if root := strings.TrimSpace(a.filesRootForSnapshot(snap)); root != "" {
			return root
		}
	}
	if a != nil {
		if wd := strings.TrimSpace(a.WorkingDir()); wd != "" {
			return wd
		}
	}
	return ""
}

func (a *App) ensureBoardCards(block *wavesrv.Block, snap *wavesrv.Snapshot) {
	if a == nil {
		return
	}
	st := a.boardState(block)
	cwd := boardCwdForBlock(a, snap, block)
	st.mu.Lock()
	if cwd == "" {
		changed := st.cwd != "" || len(st.cards) > 0 || st.offline
		st.cwd = ""
		st.cards = nil
		st.warnings = nil
		st.loadedAt = time.Time{}
		st.loading = false
		st.offline = false
		st.err = ""
		st.seq++
		st.mu.Unlock()
		if changed {
			a.bumpBoardRevision(st)
		}
		return
	}
	if st.cwd == cwd {
		if st.loading || (!st.loadedAt.IsZero() && time.Since(st.loadedAt) < 15*time.Second) {
			st.mu.Unlock()
			return
		}
	}
	st.seq++
	seq := st.seq
	st.cwd = cwd
	st.loading = true
	st.err = ""
	st.mu.Unlock()

	go func() {
		query := url.Values{}
		query.Set("cwd", cwd)
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		var response boardListResponse
		err := a.serveAPIGet(ctx, "/api/board?"+query.Encode(), &response)
		if err != nil {
			st.mu.Lock()
			if st.seq != seq {
				st.mu.Unlock()
				return
			}
			st.loading = false
			st.offline = true
			st.err = err.Error()
			st.mu.Unlock()
			a.bumpBoardRevision(st)
			return
		}
		st.mu.Lock()
		if st.seq != seq {
			st.mu.Unlock()
			return
		}
		st.cards = append([]boardCard(nil), response.Cards...)
		st.warnings = append([]boardWarning(nil), response.Warnings...)
		st.loadedAt = time.Now()
		st.loading = false
		st.offline = false
		st.err = ""
		st.mu.Unlock()
		a.bumpBoardRevision(st)
	}()
}

func (a *App) retryBoard(block *wavesrv.Block, snap *wavesrv.Snapshot) {
	st := a.boardState(block)
	st.mu.Lock()
	st.loadedAt = time.Time{}
	st.offline = false
	st.err = ""
	st.mu.Unlock()
	a.ensureBoardCards(block, snap)
}

func (a *App) moveBoardCard(block *wavesrv.Block, snap *wavesrv.Snapshot, cardID, column string) {
	st := a.boardState(block)
	st.mu.Lock()
	cwd := st.cwd
	st.mu.Unlock()
	if cwd == "" || strings.TrimSpace(cardID) == "" {
		return
	}
	go func() {
		query := url.Values{}
		query.Set("cwd", cwd)
		ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		var response struct {
			Cwd  string    `json:"cwd"`
			Card boardCard `json:"card"`
		}
		path := "/api/board/" + url.PathEscape(cardID) + "/move?" + query.Encode()
		err := a.serveAPIRequest(ctx, "POST", path, map[string]any{"cwd": cwd, "column": column}, &response)
		if err != nil {
			st.mu.Lock()
			st.err = err.Error()
			st.mu.Unlock()
			a.bumpBoardRevision(st)
			return
		}
		st.mu.Lock()
		for i := range st.cards {
			if st.cards[i].ID == cardID {
				st.cards[i].Column = column
				break
			}
		}
		st.err = ""
		st.mu.Unlock()
		a.bumpBoardRevision(st)
	}()
}

func boardColumnTitle(a *App, column string) string {
	switch column {
	case "todo":
		return a.t(i18n.BoardColumnTodo)
	case "doing":
		return a.t(i18n.BoardColumnDoing)
	case "done":
		return a.t(i18n.BoardColumnDone)
	default:
		return column
	}
}

func (a *App) renderBoardBlock(snap *wavesrv.Snapshot, block *wavesrv.Block) {
	st := a.boardState(block)
	a.ensureBoardCards(block, snap)
	title := a.explicitBlockTitle(block)
	if strings.TrimSpace(title) == "" {
		title = a.t(i18n.BlockBoard)
	}
	ui.Column().Style(blockStyle).Children(func() {
		a.blockPageHeader(block, title, a.t(i18n.BoardSubtitle))
		ui.Row().Style(
			s.Width(s.Fill), s.Height(theme.ToolbarHeight),
			s.Padding(0, theme.SpaceLG), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceSM), s.Background(theme.ToolbarBg),
			s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
		).Children(func() {
			widgets.PrimaryButton(a.t(i18n.BoardRefresh), func() { a.retryBoard(block, snap) })
			ui.Text(func() string {
				_ = st.rev.Get()
				return st.snapshot().Cwd
			}).Style(
				s.Grow(1), s.MinWidth(s.Px(0)), s.FontSize(theme.FontXS),
				muted, s.SingleLine(true), s.Ellipsis("…"),
			)
			ui.Text(func() string {
				_ = st.rev.Get()
				snapshot := st.snapshot()
				if len(snapshot.Warnings) == 0 {
					return ""
				}
				return a.tf(i18n.BoardWarnings, len(snapshot.Warnings))
			}).Style(s.FontSize(theme.FontXS), muted, s.NoShrink(true))
		})
		ui.Dynamic(func() {
			_ = st.rev.Get()
			snapshot := st.snapshot()
			switch {
			case !snapshot.Loaded && snapshot.Offline:
				a.renderBoardOffline(block, snap, snapshot)
				return
			case !snapshot.Loaded && snapshot.Loading:
				ui.Column().Style(
					s.Grow(1), s.Width(s.Fill), s.Align(s.Center), s.Justify(s.Center),
					s.Padding(theme.SpaceXL), s.Background(s.Palette.Background),
				).Children(func() {
					ui.Text(a.t(i18n.BoardLoading)).Style(s.FontSize(theme.FontSM), muted)
				})
				return
			}
			ui.Column().Style(
				s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
				s.Background(s.Palette.Background),
			).Children(func() {
				if snapshot.Offline || snapshot.Err != "" {
					ui.Row().Style(
						s.Width(s.Fill), s.Padding(theme.SpaceXS, theme.SpaceLG),
						s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
						s.Background(theme.PanelBg),
					).Children(func() {
						msg := a.t(i18n.BoardOffline)
						if strings.TrimSpace(snapshot.Err) != "" {
							msg = snapshot.Err
						}
						ui.Text(msg).Style(
							s.Grow(1), s.MinWidth(s.Px(0)), s.FontSize(theme.FontXS),
							muted, s.SingleLine(true), s.Ellipsis("…"),
						)
						widgets.PrimaryButton(a.t(i18n.BoardRetry), func() { a.retryBoard(block, snap) })
					})
				}
				if len(snapshot.Cards) == 0 {
					ui.Column().Style(
						s.Grow(1), s.Width(s.Fill), s.Align(s.Center), s.Justify(s.Center),
						s.Padding(theme.SpaceXL),
					).Children(func() {
						ui.Text(a.t(i18n.BoardEmpty)).Style(s.FontSize(theme.FontSM), muted)
					})
					return
				}
				a.renderBoardColumns(block, snap, snapshot)
			})
		})
	})
}

func (a *App) renderBoardOffline(block *wavesrv.Block, snap *wavesrv.Snapshot, snapshot boardSnapshot) {
	ui.Column().Style(
		s.Grow(1), s.Width(s.Fill), s.Align(s.Center), s.Justify(s.Center),
		s.Padding(theme.SpaceXL), s.Gap(theme.SpaceSM), s.Background(s.Palette.Background),
	).Children(func() {
		message := a.t(i18n.BoardOffline)
		if strings.TrimSpace(snapshot.Err) != "" && snapshot.Err != "zeta server is offline" {
			message = snapshot.Err
		}
		ui.Text(message).Style(
			s.FontSize(theme.FontSM), muted, s.TextAlign(s.Center), s.Wrap(true), s.MaxWidth(s.Px(520)),
		)
		widgets.PrimaryButton(a.t(i18n.BoardRetry), func() { a.retryBoard(block, snap) })
	})
}

func (a *App) renderBoardColumns(block *wavesrv.Block, snap *wavesrv.Snapshot, snapshot boardSnapshot) {
	columns := []string{"todo", "doing", "done"}
	ui.Box().Style(
		s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Overflow(s.ScrollX), s.Background(s.Palette.Background),
	).TrackScroll(a.boardState(block).horizontalScroll()).Label(a.t(i18n.BlockBoard)).Children(func() {
		ui.Row().Style(
			s.Height(s.Fill), s.MinHeight(s.Px(0)), s.Padding(theme.SpaceMD, theme.SpaceLG),
			s.Direction(s.Horizontal), s.Align(s.Stretch), s.Gap(theme.SpaceMD),
		).Children(func() {
			for _, column := range columns {
				var cards []boardCard
				for _, card := range snapshot.Cards {
					if card.Column == column {
						cards = append(cards, card)
					}
				}
				a.renderBoardColumn(block, snap, column, cards)
			}
		})
	})
}

func (a *App) renderBoardColumn(block *wavesrv.Block, snap *wavesrv.Snapshot, column string, cards []boardCard) {
	name := boardColumnTitle(a, column)
	ui.Column().Style(kanbanColumnStyle()).Role(ui.RoleGroup).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Direction(s.Horizontal),
			s.Align(s.Center), s.Gap(theme.SpaceXS),
		).Children(func() {
			ui.Text(name).Style(
				s.Grow(1), s.MinWidth(s.Px(0)), s.FontSize(theme.FontSM),
				s.FontWeight(s.Semibold), s.SingleLine(true),
			)
			ui.Text(a.tf(i18n.BoardCardCount, len(cards))).Style(
				s.FontSize(theme.FontXS), muted, s.NoShrink(true),
			)
		})
		ui.ScrollView().Style(
			s.Grow(1), s.Width(s.Fill), s.MinHeight(s.Px(0)),
		).TrackScroll(a.boardState(block).columnScroll(column)).Children(func() {
			ui.Column().Style(
				s.Width(s.Fill), s.Gap(theme.SpaceXS), s.Align(s.Stretch),
			).Children(func() {
				for _, card := range cards {
					a.renderBoardCard(block, snap, card)
				}
			})
		})
	})
}

func (a *App) renderBoardCard(block *wavesrv.Block, snap *wavesrv.Snapshot, card boardCard) {
	title := strings.TrimSpace(card.Title)
	if title == "" {
		title = card.ID
	}
	ui.Column().Style(kanbanCardStyle()).Role(ui.RoleGroup).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Direction(s.Horizontal),
			s.Align(s.Start), s.Gap(theme.SpaceXS),
		).Children(func() {
			ui.Text(title).Style(
				s.Grow(1), s.MinWidth(s.Px(0)), s.FontSize(theme.FontSM),
				s.FontWeight(s.Medium), s.Wrap(true),
			)
			widgets.MenuIconButton(widgets.Icons.More, title, func(m *ui.Menu) {
				widgets.StyleMenu(m)
				for _, target := range []string{"todo", "doing", "done"} {
					if target == card.Column {
						continue
					}
					target := target
					m.Item(a.tf(i18n.BoardMoveFormat, boardColumnTitle(a, target))).OnClick(func() {
						a.moveBoardCard(block, snap, card.ID, target)
					})
				}
			})
		})
		if body := strings.TrimSpace(card.Body); body != "" {
			ui.Text(body).Style(
				s.Width(s.Fill), s.MinWidth(s.Px(0)), s.FontSize(theme.FontXS),
				muted, s.Wrap(true), s.MaxHeight(s.Px(48)),
			)
		}
		var meta []string
		if card.Assignee == "agent" {
			meta = append(meta, a.t(i18n.BoardAssigneeAgent))
		} else if card.Assignee == "user" {
			meta = append(meta, a.t(i18n.BoardAssigneeUser))
		}
		if card.Due != nil && strings.TrimSpace(*card.Due) != "" {
			meta = append(meta, *card.Due)
		}
		if len(card.Tags) > 0 {
			meta = append(meta, "#"+strings.Join(card.Tags, " #"))
		}
		if len(meta) > 0 {
			ui.Text(strings.Join(meta, " · ")).Style(
				s.Width(s.Fill), s.MinWidth(s.Px(0)), s.FontSize(theme.FontXS),
				muted, s.SingleLine(true), s.Ellipsis("…"),
			)
		}
	})
}

func cleanupBoardViews(a *App) {
	boardViewStates.Range(func(key, _ any) bool {
		if k, ok := key.(boardViewKey); ok && k.app == a {
			boardViewStates.Delete(key)
		}
		return true
	})
}
