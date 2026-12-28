// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"

	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/i18n"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/panels"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/theme"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/wavesrv"
	"github.com/Linxira-OS/linxira-zeta/terminal/mygo-trial/native/widgets"
)

const knowledgeBaseSidebarWidth = 240

// KnowledgeBaseMeta builds block metadata for a new Knowledge Base block. It
// intentionally stores only the view id: configuration stays in env, results
// and selections stay in memory for this view, and no token is persisted.
func KnowledgeBaseMeta() map[string]any {
	return map[string]any{"view": KnowledgeBaseView}
}

type lkbPageRequest struct {
	space string
	slug  string
	lang  string
}

// kbViewState is the per-App, per-block in-memory state. Results, pages and
// selections are never cached globally or shared across principals; a new
// block starts from a fresh probe and list.
type kbViewState struct {
	mu          sync.Mutex
	bound       bool
	initial     bool
	connecting  bool
	client      *lkbClient
	baseURL     string
	querySeq    uint64
	pageSeq     uint64
	pagesSeq    uint64
	pagesReqKey string
	lastPage    lkbPageRequest
	lastQuery   lkbQueryRequest

	cfgErrSig      *ui.Signal[lkbError]
	probeBusySig   *ui.Signal[bool]
	probeReadySig  *ui.Signal[bool]
	probeErrSig    *ui.Signal[lkbError]
	spacesSig      *ui.Signal[[]lkbSpace]
	spaceSel       *ui.Signal[string]
	langSel        *ui.Signal[string]
	querySig       *ui.Signal[string]
	queryBusySig   *ui.Signal[bool]
	queryDoneSig   *ui.Signal[bool]
	queryErrSig    *ui.Signal[lkbError]
	queryResultSig *ui.Signal[lkbQueryResult]
	pagesSig       *ui.Signal[[]lkbPageSummary]
	pagesNextSig   *ui.Signal[string]
	pagesBusySig   *ui.Signal[bool]
	pagesErrSig    *ui.Signal[lkbError]
	readerOpenSig  *ui.Signal[bool]
	pageBusySig    *ui.Signal[bool]
	pageErrSig     *ui.Signal[lkbError]
	pageSig        *ui.Signal[lkbPage]
}

type kbStateKey struct {
	app     *App
	blockID string
}

var kbStates sync.Map // kbStateKey -> *kbViewState

func newKBViewState() *kbViewState {
	return &kbViewState{
		cfgErrSig:      ui.NewSignal(lkbError{}),
		probeBusySig:   ui.NewSignal(false),
		probeReadySig:  ui.NewSignal(false),
		probeErrSig:    ui.NewSignal(lkbError{}),
		spacesSig:      ui.NewSignalFunc([]lkbSpace(nil), equalLKBSpaces),
		spaceSel:       ui.NewSignal(""),
		langSel:        ui.NewSignal("en"),
		querySig:       ui.NewSignal(""),
		queryBusySig:   ui.NewSignal(false),
		queryDoneSig:   ui.NewSignal(false),
		queryErrSig:    ui.NewSignal(lkbError{}),
		queryResultSig: ui.NewSignalFunc(lkbQueryResult{}, equalLKBQueryResult),
		pagesSig:       ui.NewSignalFunc([]lkbPageSummary(nil), equalLKBPages),
		pagesNextSig:   ui.NewSignal(""),
		pagesBusySig:   ui.NewSignal(false),
		pagesErrSig:    ui.NewSignal(lkbError{}),
		readerOpenSig:  ui.NewSignal(false),
		pageBusySig:    ui.NewSignal(false),
		pageErrSig:     ui.NewSignal(lkbError{}),
		pageSig:        ui.NewSignalFunc(lkbPage{}, equalLKBPage),
	}
}

func (a *App) kbState(blockID string) *kbViewState {
	key := kbStateKey{app: a, blockID: blockID}
	if value, ok := kbStates.Load(key); ok {
		return value.(*kbViewState)
	}
	actual, _ := kbStates.LoadOrStore(key, newKBViewState())
	return actual.(*kbViewState)
}

func (st *kbViewState) bind(a *App) {
	st.mu.Lock()
	if st.bound {
		st.mu.Unlock()
		return
	}
	st.bound = true
	st.mu.Unlock()
	st.reloadConfig(a)
	lang := "en"
	if i18n.Resolve(a.currentLocale()) == i18n.LocaleChinese {
		lang = "zh"
	}
	st.langSel.Set(lang)
}

func (st *kbViewState) reloadConfig(a *App) {
	cfg := loadLKBConfig()
	client, lerr := newLKBClient(cfg)
	st.mu.Lock()
	if lerr != nil {
		st.client = nil
		st.baseURL = ""
	} else {
		st.client = client
		st.baseURL = client.base
	}
	st.mu.Unlock()
	if lerr != nil {
		st.cfgErrSig.Set(*lerr)
		return
	}
	st.cfgErrSig.Set(lkbError{})
}

func (st *kbViewState) currentClient() *lkbClient {
	st.mu.Lock()
	defer st.mu.Unlock()
	return st.client
}

func (st *kbViewState) backendBaseURL() string {
	st.mu.Lock()
	defer st.mu.Unlock()
	if st.baseURL != "" {
		return st.baseURL
	}
	return lkbDefaultBaseURL
}

func (st *kbViewState) beginInitial() bool {
	st.mu.Lock()
	defer st.mu.Unlock()
	if st.initial {
		return false
	}
	st.initial = true
	return true
}

// connectKnowledgeBase probes /openapi.json, loads spaces, then loads the
// first page list. Every failure is fail-closed: there is no local index or
// anonymous fallback.
func (a *App) connectKnowledgeBase(st *kbViewState, blockID string) {
	if st == nil || !st.cfgErrSig.Peek().isEmpty() {
		return
	}
	client := st.currentClient()
	if client == nil {
		return
	}
	st.mu.Lock()
	if st.connecting {
		st.mu.Unlock()
		return
	}
	st.connecting = true
	st.pagesReqKey = ""
	st.pagesSeq++
	st.pageSeq++
	st.querySeq++
	st.lastPage = lkbPageRequest{}
	st.lastQuery = lkbQueryRequest{}
	st.mu.Unlock()

	st.probeReadySig.Set(false)
	st.probeBusySig.Set(true)
	st.probeErrSig.Set(lkbError{})
	st.pagesErrSig.Set(lkbError{})
	st.pagesBusySig.Set(false)
	st.pagesSig.Set(nil)
	st.pagesNextSig.Set("")
	st.queryBusySig.Set(false)
	st.queryDoneSig.Set(false)
	st.queryErrSig.Set(lkbError{})
	st.queryResultSig.Set(lkbQueryResult{})
	st.readerOpenSig.Set(false)
	st.pageBusySig.Set(false)
	st.pageErrSig.Set(lkbError{})
	st.pageSig.Set(lkbPage{})

	go func() {
		probeErr := client.probe(context.Background())
		var spaces []lkbSpace
		if probeErr == nil {
			spaces, probeErr = client.listSpaces(context.Background())
			if probeErr == nil && len(spaces) == 0 {
				probeErr = &lkbError{Kind: lkbErrNoSpaces}
			}
		}
		a.post(func() {
			st.mu.Lock()
			st.connecting = false
			st.mu.Unlock()
			st.probeBusySig.Set(false)
			if probeErr != nil {
				st.probeReadySig.Set(false)
				st.probeErrSig.Set(*probeErr)
				st.spacesSig.Set(nil)
				st.pagesSig.Set(nil)
				st.pagesNextSig.Set("")
				return
			}
			chosen := st.spaceSel.Peek()
			valid := false
			for _, sp := range spaces {
				if sp.SpaceID == chosen {
					valid = true
					break
				}
			}
			if !valid || chosen == "" {
				chosen = spaces[0].SpaceID
			}
			st.spacesSig.Set(spaces)
			st.spaceSel.Set(chosen)
			st.probeReadySig.Set(true)
			st.probeErrSig.Set(lkbError{})
			a.loadKnowledgeBasePages(st, blockID, false, false)
		})
	}()
}

func (a *App) retryKnowledgeBase(st *kbViewState, blockID string) {
	if st == nil {
		return
	}
	st.probeReadySig.Set(false)
	st.probeBusySig.Set(false)
	st.probeErrSig.Set(lkbError{})
	st.reloadConfig(a)
	if !st.cfgErrSig.Peek().isEmpty() {
		return
	}
	a.connectKnowledgeBase(st, blockID)
}

// loadKnowledgeBasePages reads GET /api/v1/pages for the selected space/lang.
// Request ordering uses a sequence so a stale response never overwrites a
// newer selection.
func (a *App) loadKnowledgeBasePages(st *kbViewState, blockID string, appendMode, force bool) {
	if st == nil || !st.probeReadySig.Peek() {
		return
	}
	client := st.currentClient()
	if client == nil {
		return
	}
	space := st.spaceSel.Peek()
	lang := st.langSel.Peek()
	key := space + "\x00" + lang
	cursor := ""

	st.mu.Lock()
	if appendMode {
		if st.pagesBusySig.Peek() {
			st.mu.Unlock()
			return
		}
		cursor = st.pagesNextSig.Peek()
		if cursor == "" {
			st.mu.Unlock()
			return
		}
	} else {
		if !force && st.pagesReqKey == key {
			st.mu.Unlock()
			return
		}
		st.pagesReqKey = key
		st.pagesSeq++
	}
	seq := st.pagesSeq
	st.mu.Unlock()

	st.pagesBusySig.Set(true)
	st.pagesErrSig.Set(lkbError{})
	if !appendMode {
		st.pagesSig.Set(nil)
		st.pagesNextSig.Set("")
	}
	go func() {
		list, lerr := client.listPages(context.Background(), space, lang, "", cursor, lkbPageListLimit)
		a.post(func() {
			st.mu.Lock()
			current := st.pagesSeq == seq
			st.mu.Unlock()
			if !current {
				return
			}
			st.pagesBusySig.Set(false)
			if lerr != nil {
				if !appendMode {
					st.pagesSig.Set(nil)
					st.pagesNextSig.Set("")
				}
				st.pagesErrSig.Set(*lerr)
				return
			}
			st.pagesErrSig.Set(lkbError{})
			if appendMode {
				st.pagesSig.Set(mergeLKBPages(st.pagesSig.Peek(), list.Pages))
			} else {
				st.pagesSig.Set(list.Pages)
			}
			st.pagesNextSig.Set(list.NextCursor)
		})
	}()
}

func mergeLKBPages(base []lkbPageSummary, extra []lkbPageSummary) []lkbPageSummary {
	if len(extra) == 0 {
		return base
	}
	seen := make(map[string]struct{}, len(base)+len(extra))
	out := make([]lkbPageSummary, 0, len(base)+len(extra))
	for _, list := range [][]lkbPageSummary{base, extra} {
		for _, page := range list {
			key := page.Lang + "\x00" + page.Slug
			if _, ok := seen[key]; ok {
				continue
			}
			seen[key] = struct{}{}
			out = append(out, page)
		}
	}
	return out
}

func (a *App) submitKnowledgeBaseQuery(st *kbViewState, mode string) {
	if st == nil || !st.probeReadySig.Peek() {
		return
	}
	req := lkbQueryRequest{
		Query: st.querySig.Peek(),
		Space: st.spaceSel.Peek(),
		Lang:  st.langSel.Peek(),
		Mode:  mode,
	}
	req.Query = strings.TrimSpace(req.Query)
	if req.Query == "" {
		st.queryErrSig.Set(lkbError{Kind: lkbErrQueryEmpty})
		st.queryDoneSig.Set(false)
		st.queryResultSig.Set(lkbQueryResult{})
		return
	}
	if utf8.RuneCountInString(req.Query) > lkbMaxQueryRunes {
		st.queryErrSig.Set(lkbError{Kind: lkbErrQueryTooLarge})
		st.queryDoneSig.Set(false)
		st.queryResultSig.Set(lkbQueryResult{})
		return
	}
	a.runKnowledgeBaseQuery(st, req)
}

func (a *App) retryKnowledgeBaseQuery(st *kbViewState) {
	if st == nil || !st.probeReadySig.Peek() {
		return
	}
	st.mu.Lock()
	req := st.lastQuery
	st.mu.Unlock()
	if strings.TrimSpace(req.Query) == "" {
		return
	}
	if req.Space == "" {
		req.Space = st.spaceSel.Peek()
	}
	if req.Lang == "" {
		req.Lang = st.langSel.Peek()
	}
	a.runKnowledgeBaseQuery(st, req)
}

func (a *App) runKnowledgeBaseQuery(st *kbViewState, req lkbQueryRequest) {
	if st.queryBusySig.Peek() {
		return
	}
	client := st.currentClient()
	if client == nil {
		return
	}
	st.mu.Lock()
	st.lastQuery = req
	st.querySeq++
	seq := st.querySeq
	st.mu.Unlock()

	st.queryBusySig.Set(true)
	st.queryErrSig.Set(lkbError{})
	st.queryDoneSig.Set(false)
	st.queryResultSig.Set(lkbQueryResult{})
	go func() {
		result, lerr := client.query(context.Background(), req)
		a.post(func() {
			st.mu.Lock()
			current := st.querySeq == seq
			st.mu.Unlock()
			if !current {
				return
			}
			st.queryBusySig.Set(false)
			if lerr != nil {
				st.queryResultSig.Set(lkbQueryResult{})
				st.queryErrSig.Set(*lerr)
				st.queryDoneSig.Set(false)
				return
			}
			st.queryErrSig.Set(lkbError{})
			st.queryResultSig.Set(result)
			st.queryDoneSig.Set(true)
		})
	}()
}

func (a *App) openKnowledgeBasePage(st *kbViewState, space, slug, lang string) {
	if st == nil {
		return
	}
	space = strings.TrimSpace(space)
	slug = strings.TrimSpace(slug)
	lang = strings.TrimSpace(lang)
	client := st.currentClient()
	if client == nil {
		return
	}
	if !validLKBSegment(space) || !validLKBSegment(slug) || (lang != "" && !validLKBSegment(lang)) {
		st.readerOpenSig.Set(true)
		st.pageBusySig.Set(false)
		st.pageSig.Set(lkbPage{})
		st.pageErrSig.Set(lkbError{Kind: lkbErrInvalidArgument})
		return
	}
	st.mu.Lock()
	st.pageSeq++
	seq := st.pageSeq
	st.lastPage = lkbPageRequest{space: space, slug: slug, lang: lang}
	st.mu.Unlock()

	st.readerOpenSig.Set(true)
	st.pageBusySig.Set(true)
	st.pageErrSig.Set(lkbError{})
	st.pageSig.Set(lkbPage{})
	go func() {
		page, lerr := client.getPage(context.Background(), space, slug, lang)
		a.post(func() {
			st.mu.Lock()
			current := st.pageSeq == seq
			st.mu.Unlock()
			if !current {
				return
			}
			st.pageBusySig.Set(false)
			if lerr != nil {
				st.pageSig.Set(lkbPage{})
				st.pageErrSig.Set(*lerr)
				return
			}
			st.pageErrSig.Set(lkbError{})
			st.pageSig.Set(page)
		})
	}()
}

func (a *App) retryKnowledgeBasePage(st *kbViewState) {
	if st == nil {
		return
	}
	st.mu.Lock()
	req := st.lastPage
	st.mu.Unlock()
	if req.slug == "" {
		return
	}
	a.openKnowledgeBasePage(st, req.space, req.slug, req.lang)
}

func (a *App) openKnowledgeBasePath(st *kbViewState, rawPath string) {
	if st == nil {
		return
	}
	if space, lang, slug, ok := lkbPageRefFromPath(rawPath); ok {
		a.openKnowledgeBasePage(st, space, slug, lang)
		return
	}
	st.mu.Lock()
	st.pageSeq++
	st.lastPage = lkbPageRequest{}
	st.mu.Unlock()
	st.readerOpenSig.Set(true)
	st.pageBusySig.Set(false)
	st.pageSig.Set(lkbPage{})
	st.pageErrSig.Set(lkbError{Kind: lkbErrNotWiki})
}

func (a *App) closeKnowledgeBaseReader(st *kbViewState) {
	if st == nil {
		return
	}
	st.mu.Lock()
	st.pageSeq++
	st.mu.Unlock()
	st.readerOpenSig.Set(false)
	st.pageBusySig.Set(false)
	st.pageErrSig.Set(lkbError{})
	st.pageSig.Set(lkbPage{})
}

func (a *App) kbErrorTitle(err lkbError) string {
	switch err.Kind {
	case lkbErrConfig:
		return a.t(i18n.KnowledgeBaseSetupTitle)
	case lkbErrInvalidArgument:
		return a.t(i18n.KnowledgeBaseErrorTitle)
	case lkbErrNetwork:
		return a.t(i18n.KnowledgeBaseNetworkTitle)
	case lkbErrTimeout:
		return a.t(i18n.KnowledgeBaseTimeoutTitle)
	case lkbErrUnauthorized:
		return a.t(i18n.KnowledgeBaseAuthTitle)
	case lkbErrForbidden:
		return a.t(i18n.KnowledgeBaseForbiddenTitle)
	case lkbErrNotFound:
		return a.t(i18n.KnowledgeBaseNotFoundTitle)
	case lkbErrConflict:
		return a.t(i18n.KnowledgeBaseConflictTitle)
	case lkbErrRateLimited:
		return a.t(i18n.KnowledgeBaseRateLimitTitle)
	case lkbErrServer:
		return a.t(i18n.KnowledgeBaseServerTitle)
	case lkbErrInvalidResponse:
		return a.t(i18n.KnowledgeBaseInvalidResponseTitle)
	case lkbErrTooLarge:
		return a.t(i18n.KnowledgeBaseTooLargeTitle)
	case lkbErrCapability:
		return a.t(i18n.KnowledgeBaseCapabilityTitle)
	case lkbErrNoSpaces:
		return a.t(i18n.KnowledgeBaseNoSpacesTitle)
	default:
		return a.t(i18n.KnowledgeBaseErrorTitle)
	}
}

func (a *App) kbErrorBody(st *kbViewState, err lkbError) string {
	base := st.backendBaseURL()
	switch err.Kind {
	case lkbErrConfig:
		return a.t(i18n.KnowledgeBaseConfigURL)
	case lkbErrInvalidArgument:
		return a.t(i18n.KnowledgeBaseInvalidArgument)
	case lkbErrNetwork:
		return a.tf(i18n.KnowledgeBaseNetworkFormat, base, err.Message)
	case lkbErrTimeout:
		return a.t(i18n.KnowledgeBaseTimeoutHint)
	case lkbErrUnauthorized:
		return a.t(i18n.KnowledgeBaseAuthHint)
	case lkbErrForbidden:
		return a.t(i18n.KnowledgeBaseForbiddenHint)
	case lkbErrNotFound:
		return a.t(i18n.KnowledgeBaseNotFoundHint)
	case lkbErrConflict:
		return a.t(i18n.KnowledgeBaseConflictHint)
	case lkbErrRateLimited:
		suffix := ""
		if err.RetryAfter > 0 {
			suffix = a.tf(i18n.KnowledgeBaseRetryAfterFormat, err.RetryAfter.Round(time.Second).String())
		}
		return a.tf(i18n.KnowledgeBaseRateLimitFormat, suffix)
	case lkbErrServer:
		return a.tf(i18n.KnowledgeBaseServerFormat, err.Status, err.Message)
	case lkbErrHTTP, lkbErrBadRequest:
		return a.tf(i18n.KnowledgeBaseHTTPFormat, err.Status, err.Message)
	case lkbErrInvalidResponse:
		return a.t(i18n.KnowledgeBaseInvalidResponseHint)
	case lkbErrTooLarge:
		return a.t(i18n.KnowledgeBaseTooLargeHint)
	case lkbErrCapability:
		return a.tf(i18n.KnowledgeBaseCapabilityFormat, base, err.Missing)
	case lkbErrNoSpaces:
		return a.t(i18n.KnowledgeBaseNoSpacesHint)
	case lkbErrQueryEmpty:
		return a.t(i18n.KnowledgeBaseQueryEmpty)
	case lkbErrQueryTooLarge:
		return a.t(i18n.KnowledgeBaseQueryTooLarge)
	case lkbErrNotWiki:
		return a.t(i18n.KnowledgeBaseNotWiki)
	default:
		return err.Message
	}
}

func (a *App) kbErrorHint(st *kbViewState, err lkbError) string {
	switch err.Kind {
	case lkbErrConfig, lkbErrNetwork, lkbErrTimeout, lkbErrCapability, lkbErrNoSpaces,
		lkbErrInvalidResponse, lkbErrTooLarge, lkbErrUnauthorized:
		return a.tf(i18n.KnowledgeBaseSetupHintFormat, st.backendBaseURL())
	default:
		return ""
	}
}

func (a *App) kbErrorTone(err lkbError) theme.Tone {
	switch err.Kind {
	case lkbErrConfig, lkbErrCapability, lkbErrNoSpaces, lkbErrRateLimited, lkbErrConflict, lkbErrTooLarge:
		return theme.ToneWarning
	default:
		return theme.ToneError
	}
}

func (a *App) renderKBErrorCard(st *kbViewState, err lkbError) ui.Element {
	title := a.kbErrorTitle(err)
	body := a.kbErrorBody(st, err)
	hint := a.kbErrorHint(st, err)
	tone := a.kbErrorTone(err)
	icon := widgets.Icons.Error
	if tone == theme.ToneWarning {
		icon = widgets.Icons.Warning
	}
	return ui.Row().Style(
		s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Start),
		s.Gap(theme.SpaceSM), s.Padding(theme.SpaceMD, theme.SpaceLG),
		s.Background(theme.ToneSoftBg(tone)), s.Radius(theme.RadiusMD),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.ToneBorder(tone)),
	).Children(func() {
		ui.Icon(icon).Style(
			s.Width(theme.IconMD), s.Height(theme.IconMD),
			s.TextColor(theme.ToneText(tone)), s.NoShrink(true),
		)
		ui.Column().Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(theme.SpaceTiny)).Children(func() {
			ui.Text(title).Style(
				s.FontSize(theme.FontSM), s.FontWeight(s.Semibold),
				s.TextColor(theme.ToneText(tone)), s.Wrap(true),
			)
			ui.Text(body).Selectable().Style(
				s.FontSize(theme.FontXS), s.TextColor(s.Palette.Text), s.Wrap(true),
			)
			if hint != "" {
				ui.Text(hint).Selectable().Style(
					s.FontSize(theme.FontXS), muted, s.Wrap(true),
				)
			}
			if err.RequestID != "" {
				ui.Text(a.tf(i18n.KnowledgeBaseRequestIDFormat, err.RequestID)).Selectable().Style(
					s.FontSize(theme.FontXS), muted, s.SingleLine(true),
				)
			}
		})
	})
}

// renderKnowledgeBaseBlock is the entry point routed by view.go for
// KnowledgeBaseView. It is strictly read-only: the only non-GET call is
// POST /api/v1/query.
func (a *App) renderKnowledgeBaseBlock(snap *wavesrv.Snapshot, block *wavesrv.Block) {
	if block == nil {
		return
	}
	st := a.kbState(block.OID)
	st.bind(a)
	if st.beginInitial() {
		blockID := block.OID
		a.post(func() {
			if !st.cfgErrSig.Peek().isEmpty() {
				return
			}
			a.connectKnowledgeBase(st, blockID)
		})
	}
	blockID := block.OID
	ui.Watch(func() string {
		return st.spaceSel.Get() + "\x00" + st.langSel.Get()
	}, func(key, prev string) {
		if key == prev || !st.probeReadySig.Peek() {
			return
		}
		a.loadKnowledgeBasePages(st, blockID, false, false)
	})

	title := a.blockTitleText(snap, block.OID)
	if strings.TrimSpace(title) == "" || title == KnowledgeBaseView {
		title = a.t(i18n.KnowledgeBaseTitle)
	}
	ui.Column().Style(blockStyle).Children(func() {
		a.blockPageHeader(block, title, a.t(i18n.KnowledgeBaseSubtitle))
		ui.Column().Style(
			s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
			s.Padding(theme.SpaceMD, theme.SpaceXL), s.Gap(theme.SpaceSM), s.Align(s.Stretch),
		).Children(func() {
			a.renderKBToolbar(st, block)
			ui.Dynamic(func() {
				_ = a.locale.Get()
				if err := st.cfgErrSig.Get(); !err.isEmpty() {
					a.renderKBErrorCard(st, err)
					ui.Row().Style(s.Width(s.Fill), s.Direction(s.Horizontal), s.Gap(theme.SpaceSM)).Children(func() {
						ui.Button(a.t(i18n.KnowledgeBaseRetry)).OnClick(func() {
							a.retryKnowledgeBase(st, blockID)
						})
					})
					return
				}
				if err := st.probeErrSig.Get(); !err.isEmpty() {
					a.renderKBErrorCard(st, err)
					ui.Row().Style(s.Width(s.Fill), s.Direction(s.Horizontal), s.Gap(theme.SpaceSM)).Children(func() {
						ui.Button(a.t(i18n.KnowledgeBaseRetry)).OnClick(func() {
							a.retryKnowledgeBase(st, blockID)
						})
					})
					return
				}
				if st.probeBusySig.Get() || !st.probeReadySig.Get() {
					ui.Row().Style(
						s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
						s.Gap(theme.SpaceSM), s.Padding(theme.SpaceLG),
					).Children(func() {
						ui.Icon(widgets.Icons.Search).Style(
							s.Width(theme.IconSM), s.Height(theme.IconSM),
							s.TextColor(s.Palette.TextMuted),
						)
						ui.Text(a.t(i18n.KnowledgeBaseConnecting)).Style(
							s.FontSize(theme.FontSM), muted,
						)
					})
					return
				}
				ui.Row().Style(
					s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
					s.Direction(s.Horizontal), s.Align(s.Stretch), s.Gap(theme.SpaceSM),
				).Children(func() {
					a.renderKBSidebar(st, block)
					ui.Column().Style(
						s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
						s.Align(s.Stretch),
					).Children(func() {
						ui.Dynamic(func() {
							_ = a.locale.Get()
							if st.readerOpenSig.Get() {
								a.renderKBReader(st, block)
							} else {
								a.renderKBQueryPane(st, block)
							}
						})
					})
				})
			})
		})
	})
}

func (a *App) renderKBToolbar(st *kbViewState, block *wavesrv.Block) {
	runSearch := func() { a.submitKnowledgeBaseQuery(st, "search") }
	runAnswer := func() { a.submitKnowledgeBaseQuery(st, "answer") }
	spaceName := func(spaceID string) string {
		spaces := st.spacesSig.Get()
		_ = a.locale.Get()
		if spaceID == "" {
			return a.t(i18n.KnowledgeBaseNotAvailable)
		}
		for _, sp := range spaces {
			if sp.SpaceID == spaceID {
				if strings.TrimSpace(sp.Name) != "" {
					return sp.Name
				}
				return sp.SpaceID
			}
		}
		return spaceID
	}
	spaceOptions := func() []string {
		spaces := st.spacesSig.Peek()
		out := make([]string, 0, len(spaces))
		for _, sp := range spaces {
			out = append(out, sp.SpaceID)
		}
		return out
	}
	langName := func(lang string) string {
		_ = a.locale.Get()
		if lang == "zh" {
			return a.t(i18n.KnowledgeBaseLangZh)
		}
		return a.t(i18n.KnowledgeBaseLangEn)
	}
	disabledQuery := func() bool {
		return !st.probeReadySig.Get() || st.queryBusySig.Get() || st.probeBusySig.Get()
	}

	ui.Column().Style(s.Width(s.Fill), s.Gap(theme.SpaceSM), s.Align(s.Stretch)).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceSM), s.MinWidth(s.Px(0)),
		).Children(func() {
			ui.SelectNamed(st.spaceSel, spaceOptions, spaceName).
				Label(a.t(i18n.KnowledgeBaseSpace)).
				Style(s.Width(s.Px(210)), s.Height(theme.ControlMD), s.FontSize(theme.FontSM))
			ui.SelectNamed(st.langSel, []string{"zh", "en"}, langName).
				Label(a.t(i18n.KnowledgeBaseLanguage)).
				Style(s.Width(s.Px(130)), s.Height(theme.ControlMD), s.FontSize(theme.FontSM))
			ui.Box().Style(s.Grow(1))
			ui.Button(a.t(i18n.KnowledgeBaseRefresh)).Disabled(func() bool {
				return st.probeBusySig.Get()
			}).OnClick(func() {
				if st.probeReadySig.Peek() {
					a.loadKnowledgeBasePages(st, block.OID, false, true)
					return
				}
				a.retryKnowledgeBase(st, block.OID)
			}).Style(s.Height(theme.ControlMD), s.FontSize(theme.FontSM), s.NoShrink(true))
			readOnlyBadge(a.t(i18n.KnowledgeBaseReadOnly))
		})
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceSM), s.MinWidth(s.Px(0)),
		).Children(func() {
			input := ui.TextInput(st.querySig).
				Placeholder(a.t(i18n.KnowledgeBaseQueryPlaceholder)).
				MaxLength(lkbMaxQueryRunes).
				OnSubmit(runSearch).
				ReadOnly(func() bool { return st.queryBusySig.Get() })
			input.Label(a.t(i18n.KnowledgeBaseQueryLabel))
			input.Style(s.Grow(1), s.MinWidth(s.Px(0)), s.Height(theme.ControlMD), s.FontSize(theme.FontSM))
			ui.Button(a.t(i18n.KnowledgeBaseSearch)).Disabled(disabledQuery).OnClick(runSearch).
				Style(s.Height(theme.ControlMD), s.FontSize(theme.FontSM), s.NoShrink(true))
			ui.Button(a.t(i18n.KnowledgeBaseAnswer)).Disabled(disabledQuery).OnClick(runAnswer).
				Style(s.Height(theme.ControlMD), s.FontSize(theme.FontSM), s.NoShrink(true))
			readOnlyBadge(a.t(i18n.KnowledgeBaseReadOnly)).Tooltip(a.t(i18n.KnowledgeBaseReadOnlyHint))
		})
	})
}

func (a *App) renderKBSidebar(st *kbViewState, block *wavesrv.Block) {
	ui.Column().Style(
		s.Width(s.Px(knowledgeBaseSidebarWidth)), s.NoShrink(true), s.Height(s.Fill),
		s.MinHeight(s.Px(0)), s.Align(s.Stretch), s.Gap(theme.SpaceTiny),
		s.Padding(theme.SpaceSM), s.Background(theme.SidebarBg),
		s.Radius(theme.RadiusLG), s.BorderWidth(theme.Hairline),
		s.BorderColor(theme.BorderSubtle), s.Overflow(s.Clip),
	).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceXS), s.Padding(0, theme.SpaceXS),
		).Children(func() {
			ui.Icon(widgets.Icons.List).Style(
				s.Width(theme.IconSM), s.Height(theme.IconSM), s.TextColor(s.Palette.TextMuted),
			)
			ui.Text(a.t(i18n.KnowledgeBasePages)).Style(
				s.FontSize(theme.FontXS), s.FontWeight(s.Medium), s.SingleLine(true),
			)
		})
		ui.Dynamic(func() {
			_ = a.locale.Get()
			pages := st.pagesSig.Get()
			busy := st.pagesBusySig.Get()
			err := st.pagesErrSig.Get()
			next := st.pagesNextSig.Get()

			if !err.isEmpty() {
				a.renderKBErrorCard(st, err)
				ui.Row().Style(s.Width(s.Fill), s.Direction(s.Horizontal), s.Gap(theme.SpaceSM)).Children(func() {
					ui.Button(a.t(i18n.KnowledgeBaseRetry)).OnClick(func() {
						a.loadKnowledgeBasePages(st, block.OID, false, true)
					})
				})
			}
			if len(pages) == 0 && busy {
				ui.Text(a.t(i18n.KnowledgeBasePagesLoading)).Style(
					s.FontSize(theme.FontXS), muted, s.Padding(theme.SpaceXS), s.Wrap(true),
				)
				return
			}
			if len(pages) == 0 && err.isEmpty() {
				ui.Text(a.t(i18n.KnowledgeBasePagesEmpty)).Style(
					s.FontSize(theme.FontXS), muted, s.Padding(theme.SpaceXS), s.Wrap(true),
				)
				return
			}
			if len(pages) == 0 {
				return
			}
			list := ui.List(st.pagesSig, func(page lkbPageSummary) string {
				return page.Lang + "|" + page.Slug
			}, func(page lkbPageSummary, row ui.ListRow) {
				title := page.Title
				if strings.TrimSpace(title) == "" {
					title = page.Slug
				}
				ui.Column().Style(
					s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(theme.SpaceTiny),
				).Children(func() {
					ui.Text(title).Tooltip(title).Style(
						s.FontSize(theme.FontSM), s.SingleLine(true),
					)
					if page.Slug != "" && page.Slug != title {
						ui.Text(page.Slug).Tooltip(page.Slug).Style(
							s.FontSize(theme.FontXS), muted, s.SingleLine(true),
						)
					}
				})
				open := func() {
					space := st.spaceSel.Peek()
					lang := page.Lang
					if strings.TrimSpace(lang) == "" {
						lang = st.langSel.Peek()
					}
					a.openKnowledgeBasePage(st, space, page.Slug, lang)
				}
				row.Element().Label(title).OnClick(open)
			})
			list.RowHeight(42).
				Label(a.t(i18n.KnowledgeBasePages)).
				RowStyle(s.Of(
					s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
					s.Gap(theme.SpaceXS), s.Padding(0, theme.SpaceXS),
					s.Radius(theme.RadiusSM), s.Cursor(s.CursorPointer),
					s.Hover(s.Background(s.Palette.SurfaceHover)),
				)).
				OnActivate(func(page lkbPageSummary) {
					lang := page.Lang
					if strings.TrimSpace(lang) == "" {
						lang = st.langSel.Peek()
					}
					a.openKnowledgeBasePage(st, st.spaceSel.Peek(), page.Slug, lang)
				}).
				Style(s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)))
			if next != "" {
				ui.Button(a.t(i18n.KnowledgeBaseLoadMore)).Disabled(busy).OnClick(func() {
					a.loadKnowledgeBasePages(st, block.OID, true, false)
				}).Style(s.Width(s.Fill), s.Height(theme.ControlMD), s.FontSize(theme.FontSM))
			}
		})
	})
}

func (a *App) renderKBQueryPane(st *kbViewState, block *wavesrv.Block) {
	ui.Dynamic(func() {
		_ = a.locale.Get()
		if st.queryBusySig.Get() {
			ui.Row().Style(
				s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
				s.Gap(theme.SpaceSM), s.Padding(theme.SpaceLG),
			).Children(func() {
				ui.Icon(widgets.Icons.Search).Style(
					s.Width(theme.IconSM), s.Height(theme.IconSM),
					s.TextColor(s.Palette.TextMuted),
				)
				ui.Text(a.t(i18n.KnowledgeBaseSearching)).Style(
					s.FontSize(theme.FontSM), muted,
				)
			})
			return
		}
		if err := st.queryErrSig.Get(); !err.isEmpty() {
			ui.Column().Style(
				s.Width(s.Fill), s.Grow(1), s.MinHeight(s.Px(0)),
				s.Padding(theme.SpaceMD, theme.SpaceLG), s.Gap(theme.SpaceSM),
				s.Align(s.Stretch),
			).Children(func() {
				a.renderKBErrorCard(st, err)
				st.mu.Lock()
				hasRetry := strings.TrimSpace(st.lastQuery.Query) != ""
				st.mu.Unlock()
				if hasRetry && err.Kind != lkbErrQueryEmpty && err.Kind != lkbErrQueryTooLarge {
					ui.Row().Style(
						s.Width(s.Fill), s.Direction(s.Horizontal), s.Gap(theme.SpaceSM),
					).Children(func() {
						ui.Button(a.t(i18n.KnowledgeBaseRetry)).OnClick(func() {
							a.retryKnowledgeBaseQuery(st)
						})
					})
				}
			})
			return
		}
		if !st.queryDoneSig.Get() {
			widgets.EmptyState(a.t(i18n.KnowledgeBaseEmptyTitle), a.t(i18n.KnowledgeBaseEmptyHint))
			return
		}
		result := st.queryResultSig.Get()
		ui.ScrollView().Style(
			s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		).Children(func() {
			ui.Column().Style(
				s.Width(s.Fill), s.Padding(theme.SpaceMD, theme.SpaceLG),
				s.Gap(theme.SpaceSM), s.Align(s.Stretch),
			).Children(func() {
				a.renderKBResult(st, result)
			})
		})
	})
}

func (a *App) renderKBResult(st *kbViewState, result lkbQueryResult) {
	st.mu.Lock()
	originalQuery := st.lastQuery.Query
	st.mu.Unlock()

	if result.Mode == "" && result.Answer == nil && result.Results == nil && len(result.Degraded) == 0 {
		ui.Text(a.t(i18n.KnowledgeBaseNoResults)).Style(s.FontSize(theme.FontSM), muted, s.Wrap(true))
		return
	}

	if result.Mode != "" {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceSM), s.MinWidth(s.Px(0)),
		).Children(func() {
			ui.Text(a.tf(i18n.KnowledgeBaseModeFormat, result.Mode)).Style(
				s.FontSize(theme.FontXS), s.FontWeight(s.Medium), s.SingleLine(true),
			)
			if result.Results != nil && (result.Results.ModeRequested != "" || result.Results.ModeUsed != "") {
				requested := result.Results.ModeRequested
				if requested == "" {
					requested = a.t(i18n.KnowledgeBaseUnknown)
				}
				used := result.Results.ModeUsed
				if used == "" {
					used = a.t(i18n.KnowledgeBaseUnknown)
				}
				ui.Text(a.tf(i18n.KnowledgeBaseRetrievalModeFormat, requested, used)).Style(
					s.FontSize(theme.FontXS), muted, s.SingleLine(true),
				)
			}
		})
	}
	if result.RewrittenQuery != "" && result.RewrittenQuery != originalQuery {
		ui.Text(a.tf(i18n.KnowledgeBaseRewrittenQueryFmt, lkbClampRunes(result.RewrittenQuery, 512))).Style(
			s.FontSize(theme.FontXS), muted, s.Wrap(true),
		)
	}

	if answer := result.Answer; answer != nil {
		ui.Column().Style(
			s.Width(s.Fill), s.Gap(theme.SpaceSM), s.Padding(theme.SpaceMD),
			s.Background(theme.CardBg), s.Radius(theme.RadiusLG),
			s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
		).Children(func() {
			ui.Row().Style(
				s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
				s.Gap(theme.SpaceSM),
			).Children(func() {
				ui.Text(a.t(i18n.KnowledgeBaseAnswerSection)).Style(
					s.FontSize(theme.FontXS), s.FontWeight(s.Semibold), muted,
				)
				if answer.Mode != "" {
					ui.Text(a.tf(i18n.KnowledgeBaseAnswerModeFormat, answer.Mode)).Style(
						s.FontSize(theme.FontXS), muted,
					)
				}
			})
			if answer.HasAnswer {
				ui.Text(answer.Answer).Selectable().Style(
					s.FontSize(theme.FontSM), s.Wrap(true), s.LineHeight(theme.LineBody),
				)
			} else {
				ui.Text(a.t(i18n.KnowledgeBaseNoAnswer)).Style(s.FontSize(theme.FontSM), muted, s.Wrap(true))
			}
			if answer.Confidence.Present || answer.HasKnowledgeAsOf {
				ui.Row().Style(
					s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
					s.Gap(theme.SpaceSM), s.MinWidth(s.Px(0)),
				).Children(func() {
					if answer.Confidence.Present {
						band := answer.Confidence.Band
						if strings.TrimSpace(band) == "" {
							band = a.t(i18n.KnowledgeBaseUnknown)
						}
						confidence := ui.Text(a.tf(i18n.KnowledgeBaseConfidenceFormat, band, answer.Confidence.Score)).Style(
							s.FontSize(theme.FontXS), muted, s.SingleLine(true),
						)
						if basis := strings.Join(answer.Confidence.Basis, ", "); basis != "" {
							confidence = confidence.Tooltip(lkbClampRunes(basis, lkbMaxErrorTextRunes))
						}
					}
					knowledge := a.t(i18n.KnowledgeBaseNotAvailable)
					if answer.HasKnowledgeAsOf {
						knowledge = answer.KnowledgeAsOf
					}
					ui.Text(a.tf(i18n.KnowledgeBaseKnowledgeAsOfFormat, knowledge)).Style(
						s.FontSize(theme.FontXS), muted, s.SingleLine(true),
					)
				})
			}
			ui.Text(a.t(i18n.KnowledgeBaseCitations)).Style(
				s.FontSize(theme.FontXS), s.FontWeight(s.Semibold), muted,
			)
			if len(answer.Citations) == 0 {
				ui.Text(a.t(i18n.KnowledgeBaseNoCitations)).Style(
					s.FontSize(theme.FontXS), muted, s.Wrap(true),
				)
			} else {
				for i, citation := range answer.Citations {
					a.renderKBCitationRow(st, i+1, citation)
				}
			}
		})
	}

	if len(result.Degraded) > 0 {
		ui.Column().Style(
			s.Width(s.Fill), s.Gap(theme.SpaceTiny), s.Padding(theme.SpaceMD, theme.SpaceLG),
			s.Background(theme.BgWarning), s.Radius(theme.RadiusMD),
			s.BorderWidth(theme.Hairline), s.BorderColor(theme.ToneBorder(theme.ToneWarning)),
		).Children(func() {
			ui.Text(a.t(i18n.KnowledgeBaseDegraded)).Style(
				s.FontSize(theme.FontXS), s.FontWeight(s.Semibold),
				s.TextColor(theme.ToneText(theme.ToneWarning)),
			)
			for _, item := range result.Degraded {
				line := item.Code
				if line == "" {
					line = item.Capability
				}
				if line == "" {
					line = a.t(i18n.KnowledgeBaseUnknown)
				}
				if item.Impact != "" {
					line += " — " + item.Impact
				}
				ui.Text(line).Selectable().Style(
					s.FontSize(theme.FontXS), s.TextColor(s.Palette.Text), s.Wrap(true),
				)
			}
		})
	}

	if result.Results != nil {
		ui.Text(a.tf(i18n.KnowledgeBaseResultsCountFormat, len(result.Results.Hits))).Style(
			s.FontSize(theme.FontXS), s.FontWeight(s.Semibold), muted,
		)
		if len(result.Results.Hits) == 0 {
			ui.Text(a.t(i18n.KnowledgeBaseNoResults)).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
			return
		}
		for _, hit := range result.Results.Hits {
			a.renderKBHitRow(st, hit)
		}
	}
}

func kbRowStyle() s.Attr {
	return s.Of(
		s.Width(s.Fill), s.Direction(s.Vertical), s.Gap(theme.SpaceTiny),
		s.Padding(theme.SpaceSM, theme.SpaceMD), s.Background(theme.CardBg),
		s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
		s.Radius(theme.RadiusMD), s.Cursor(s.CursorPointer),
		s.Hover(s.Background(s.Palette.SurfaceHover)),
	)
}

func lkbLocationLabel(path string, start, end int) string {
	path = strings.TrimSpace(path)
	if path == "" {
		return ""
	}
	if start > 0 || end > 0 {
		return fmt.Sprintf("%s:%d-%d", path, start, end)
	}
	return path
}

func (a *App) renderKBCitationRow(st *kbViewState, index int, citation lkbCitation) {
	location := lkbLocationLabel(citation.Path, citation.LineStart, citation.LineEnd)
	if location == "" {
		location = a.t(i18n.KnowledgeBaseUnknown)
	}
	label := fmt.Sprintf("[%d] %s", index, location)
	quote := lkbClampRunes(strings.TrimSpace(citation.Quote), 280)
	ui.Row().Style(kbRowStyle()).Role(ui.RoleButton).Label(label).OnClick(func() {
		a.openKnowledgeBasePath(st, citation.Path)
	}).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceXS), s.MinWidth(s.Px(0)),
		).Children(func() {
			ui.Text(fmt.Sprintf("[%d]", index)).Style(
				s.FontSize(theme.FontXS), s.FontWeight(s.Semibold),
				s.TextColor(s.Palette.Accent), s.NoShrink(true),
			)
			ui.Text(location).Tooltip(location).Style(
				s.Grow(1), s.MinWidth(s.Px(0)), s.FontSize(theme.FontSM), s.SingleLine(true),
			)
		})
		if quote != "" {
			ui.Text(quote).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
		}
	})
}

func (a *App) renderKBHitRow(st *kbViewState, hit lkbHit) {
	title := strings.TrimSpace(hit.Title)
	location := lkbLocationLabel(hit.Path, hit.LineStart, hit.LineEnd)
	if title == "" {
		title = location
	}
	if title == "" {
		title = a.t(i18n.KnowledgeBaseUnknown)
	}
	quote := lkbClampRunes(strings.TrimSpace(hit.Quote), 280)
	ui.Row().Style(kbRowStyle()).Role(ui.RoleButton).Label(title).OnClick(func() {
		a.openKnowledgeBasePath(st, hit.Path)
	}).Children(func() {
		ui.Text(title).Tooltip(title).Style(
			s.Width(s.Fill), s.FontSize(theme.FontSM), s.FontWeight(s.Medium), s.SingleLine(true),
		)
		if location != "" && location != title {
			ui.Text(location).Tooltip(location).Style(
				s.Width(s.Fill), s.FontSize(theme.FontXS), muted, s.SingleLine(true),
			)
		}
		if quote != "" {
			ui.Text(quote).Style(s.FontSize(theme.FontXS), muted, s.Wrap(true))
		}
	})
}

func (a *App) renderKBReader(st *kbViewState, block *wavesrv.Block) {
	ui.Column().Style(
		s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		s.Align(s.Stretch), s.Gap(theme.SpaceSM), s.Padding(theme.SpaceMD, theme.SpaceLG),
	).Children(func() {
		ui.Row().Style(
			s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceSM),
		).Children(func() {
			ui.Button(a.t(i18n.KnowledgeBaseBack)).OnClick(func() {
				a.closeKnowledgeBaseReader(st)
			}).Style(s.Height(theme.ControlMD), s.FontSize(theme.FontSM), s.NoShrink(true))
		})
		ui.Dynamic(func() {
			_ = a.locale.Get()
			if st.pageBusySig.Get() {
				ui.Text(a.t(i18n.KnowledgeBaseReadingPage)).Style(
					s.FontSize(theme.FontSM), muted, s.Padding(theme.SpaceSM),
				)
				return
			}
			if err := st.pageErrSig.Get(); !err.isEmpty() {
				a.renderKBErrorCard(st, err)
				st.mu.Lock()
				hasRetry := st.lastPage.slug != "" && err.Kind != lkbErrNotWiki && err.Kind != lkbErrInvalidArgument
				st.mu.Unlock()
				if hasRetry {
					ui.Row().Style(
						s.Width(s.Fill), s.Direction(s.Horizontal), s.Gap(theme.SpaceSM),
					).Children(func() {
						ui.Button(a.t(i18n.KnowledgeBaseRetry)).OnClick(func() {
							a.retryKnowledgeBasePage(st)
						})
					})
				}
				return
			}
			page := st.pageSig.Get()
			if page.Slug == "" && page.Title == "" && page.Markdown == "" {
				widgets.EmptyState(a.t(i18n.KnowledgeBaseEmptyTitle), a.t(i18n.KnowledgeBaseEmptyHint))
				return
			}
			ui.Column().Style(s.Width(s.Fill), s.Gap(theme.SpaceTiny)).Children(func() {
				title := page.Title
				if strings.TrimSpace(title) == "" {
					title = page.Slug
				}
				ui.Text(title).Style(
					s.Width(s.Fill), s.FontSize(theme.FontXL), s.FontWeight(s.Semibold), s.Wrap(true),
				)
				version := page.Version
				if version == 0 {
					version = page.RevisionVersion
				}
				ui.Text(a.tf(i18n.KnowledgeBasePageMetaFormat, page.Space, page.Lang, page.Slug, version)).Style(
					s.Width(s.Fill), s.FontSize(theme.FontXS), muted, s.Wrap(true),
				)
				if page.Author != "" {
					ui.Text(a.tf(i18n.KnowledgeBasePageAuthorFormat, page.Author)).Style(
						s.Width(s.Fill), s.FontSize(theme.FontXS), muted, s.Wrap(true),
					)
				}
				if page.UpdatedAt != "" {
					ui.Text(a.tf(i18n.KnowledgeBasePageUpdatedFormat, page.UpdatedAt)).Style(
						s.Width(s.Fill), s.FontSize(theme.FontXS), muted, s.Wrap(true),
					)
				}
			})
			if strings.TrimSpace(page.Markdown) == "" {
				ui.Text(a.t(i18n.KnowledgeBasePageEmpty)).Style(
					s.FontSize(theme.FontSM), muted, s.Wrap(true),
				)
				return
			}
			md := panels.NewMarkdownView(page.Markdown, func(raw string) {
				if ui.SafeToOpen(raw) {
					_ = mygo.Shell.OpenExternal(raw)
				}
			})
			md.View().Style(s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)))
		})
	})
}

func equalLKBSpaces(a, b []lkbSpace) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func equalLKBPages(a, b []lkbPageSummary) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func equalLKBPage(a, b lkbPage) bool {
	return a == b
}

func equalLKBDegraded(a, b []lkbDegraded) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func equalLKBHits(a, b []lkbHit) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func equalLKBCitations(a, b []lkbCitation) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func equalLKBConfidence(a, b lkbConfidence) bool {
	if a.Score != b.Score || a.Band != b.Band || a.Present != b.Present || len(a.Basis) != len(b.Basis) {
		return false
	}
	for i := range a.Basis {
		if a.Basis[i] != b.Basis[i] {
			return false
		}
	}
	return true
}

func equalLKBAnswer(a, b *lkbAnswer) bool {
	if a == nil || b == nil {
		return a == b
	}
	return a.Answer == b.Answer && a.HasAnswer == b.HasAnswer &&
		equalLKBCitations(a.Citations, b.Citations) &&
		equalLKBConfidence(a.Confidence, b.Confidence) &&
		equalLKBDegraded(a.Degraded, b.Degraded) &&
		a.KnowledgeAsOf == b.KnowledgeAsOf &&
		a.HasKnowledgeAsOf == b.HasKnowledgeAsOf &&
		a.Mode == b.Mode
}

func equalLKBResults(a, b *lkbSearchResults) bool {
	if a == nil || b == nil {
		return a == b
	}
	return a.Query == b.Query && a.ModeRequested == b.ModeRequested &&
		a.ModeUsed == b.ModeUsed && a.Lang == b.Lang &&
		a.KeywordEngine == b.KeywordEngine && a.AsOf == b.AsOf &&
		equalLKBHits(a.Hits, b.Hits) && equalLKBDegraded(a.Degraded, b.Degraded)
}

func equalLKBQueryResult(a, b lkbQueryResult) bool {
	return a.Mode == b.Mode && a.RewrittenQuery == b.RewrittenQuery &&
		a.ConversationID == b.ConversationID && a.RequestedAction == b.RequestedAction &&
		equalLKBResults(a.Results, b.Results) && equalLKBAnswer(a.Answer, b.Answer) &&
		equalLKBDegraded(a.Degraded, b.Degraded)
}
