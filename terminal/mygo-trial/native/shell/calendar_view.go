// SPDX-License-Identifier: Apache-2.0

package shell

import (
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

type calendarViewState struct {
	month    *ui.Signal[string]
	selected *ui.Signal[string]
}

type calendarViewKey struct {
	app     *App
	blockID string
}

var calendarViewStates sync.Map // calendarViewKey -> *calendarViewState

func (a *App) calendarViewState(block *wavesrv.Block) *calendarViewState {
	blockID := ""
	if block != nil {
		blockID = block.OID
	}
	key := calendarViewKey{app: a, blockID: blockID}
	if value, ok := calendarViewStates.Load(key); ok {
		return value.(*calendarViewState)
	}
	now := time.Now()
	state := &calendarViewState{
		month:    ui.NewSignal(now.Format("2006-01")),
		selected: ui.NewSignal(now.Format("2006-01-02")),
	}
	actual, _ := calendarViewStates.LoadOrStore(key, state)
	return actual.(*calendarViewState)
}

func calendarMonthFromKey(key string) time.Time {
	if parsed, err := time.ParseInLocation("2006-01", strings.TrimSpace(key), time.Local); err == nil {
		return parsed
	}
	now := time.Now()
	return time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
}

func (a *App) renderCalendarBlock(snap *wavesrv.Snapshot, block *wavesrv.Block) {
	state := a.calendarViewState(block)
	title := a.explicitBlockTitle(block)
	if strings.TrimSpace(title) == "" {
		title = a.t(i18n.BlockCalendar)
	}
	cwd := boardCwdForBlock(a, snap, block)
	ui.Column().Style(blockStyle).Children(func() {
		a.blockPageHeader(block, title, a.t(i18n.CalendarSubtitle))
		ui.Row().Style(
			s.Width(s.Fill), s.Height(theme.ToolbarHeight),
			s.Padding(0, theme.SpaceLG), s.Direction(s.Horizontal), s.Align(s.Center),
			s.Gap(theme.SpaceSM), s.Background(theme.ToolbarBg),
			s.BorderWidth(0, 0, theme.Hairline, 0), s.BorderColor(theme.BorderSubtle),
		).Children(func() {
			widgets.CompactIconButton(widgets.Icons.ArrowLeft, a.t(i18n.CalendarPrevMonth), func() {
				current := calendarMonthFromKey(state.month.Peek())
				prev := current.AddDate(0, -1, 0)
				state.month.Set(prev.Format("2006-01"))
			})
			widgets.CompactIconButton(widgets.Icons.ArrowRight, a.t(i18n.CalendarNextMonth), func() {
				current := calendarMonthFromKey(state.month.Peek())
				next := current.AddDate(0, 1, 0)
				state.month.Set(next.Format("2006-01"))
			})
			widgets.PrimaryButton(a.t(i18n.CalendarToday), func() {
				now := time.Now()
				state.month.Set(now.Format("2006-01"))
				state.selected.Set(now.Format("2006-01-02"))
			})
			widgets.PrimaryButton(a.t(i18n.CalendarRefresh), func() {
				cache := a.calendarSnapshot()
				a.retryCalendar(cache.Cwd, cache.From, cache.To)
			})
			ui.Text(cwd).Style(
				s.Grow(1), s.MinWidth(s.Px(0)), s.FontSize(theme.FontXS),
				muted, s.SingleLine(true), s.Ellipsis("…"),
			)
		})
		scroll := ui.ScrollView().Style(
			s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
		)
		scroll.Children(func() {
			ui.Dynamic(func() {
				monthKey := state.month.Get()
				selectedKey := state.selected.Get()
				_ = a.locale.Get()
				cache := a.calendarCache()
				_ = cache.rev.Get()
				now := time.Now()
				locale := a.currentLocale()
				monthTime := calendarMonthFromKey(monthKey)
				from, to := calendarMonthWindow(monthTime, locale)
				a.ensureCalendarEvents(cwd, from, to)
				cs := a.calendarSnapshot()
				if !cs.Loaded && cs.Offline {
					ui.Column().Style(
						s.Grow(1), s.Width(s.Fill), s.Align(s.Center), s.Justify(s.Center),
						s.Padding(theme.SpaceXL), s.Gap(theme.SpaceSM), s.Background(s.Palette.Background),
					).Children(func() {
						ui.Text(a.t(i18n.CalendarOffline)).Style(
							s.FontSize(theme.FontSM), muted, s.TextAlign(s.Center), s.Wrap(true),
						)
						widgets.PrimaryButton(a.t(i18n.CalendarRetry), func() {
							a.retryCalendar(cwd, from, to)
						})
					})
					return
				}
				if !cs.Loaded && cs.Loading {
					ui.Column().Style(
						s.Grow(1), s.Width(s.Fill), s.Align(s.Center), s.Justify(s.Center),
						s.Padding(theme.SpaceXL),
					).Children(func() {
						ui.Text(a.t(i18n.CalendarLoading)).Style(s.FontSize(theme.FontSM), muted)
					})
					return
				}
				byDay := calendarEventsByDay(cs.Events, time.Local)
				ui.Column().Style(
					s.Grow(1), s.Width(s.Fill), s.MinWidth(s.Px(0)), s.MinHeight(s.Px(0)),
					s.Background(s.Palette.Background),
				).Children(func() {
					if cs.Offline || cs.Err != "" || len(cs.Warnings) > 0 {
						ui.Row().Style(
							s.Width(s.Fill), s.Padding(theme.SpaceXS, theme.SpaceLG),
							s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(theme.SpaceSM),
							s.Background(theme.PanelBg),
						).Children(func() {
							message := ""
							if cs.Offline || cs.Err != "" {
								message = a.t(i18n.CalendarOffline)
								if strings.TrimSpace(cs.Err) != "" && cs.Err != "zeta server is offline" {
									message = cs.Err
								}
							} else if len(cs.Warnings) > 0 {
								message = a.tf(i18n.CalendarWarnings, len(cs.Warnings))
							}
							ui.Text(message).Style(
								s.Grow(1), s.MinWidth(s.Px(0)), s.FontSize(theme.FontXS),
								muted, s.SingleLine(true), s.Ellipsis("…"),
							)
							if cs.Offline {
								widgets.PrimaryButton(a.t(i18n.CalendarRetry), func() {
									a.retryCalendar(cwd, from, to)
								})
							}
						})
					}
					ui.Column().Style(
						s.Width(s.Fill), s.Padding(theme.SpaceMD, theme.SpaceLG),
					).Children(func() {
						ui.Row().Style(
							s.Width(s.Fill), s.Direction(s.Horizontal), s.Align(s.Start),
							s.Gap(theme.SpaceLG), s.MinWidth(s.Px(0)),
						).Children(func() {
							ui.Column().Style(
								s.Width(s.Px(380)), s.NoShrink(true), s.Gap(theme.SpaceSM),
								s.Padding(theme.SpaceMD), s.Background(theme.CardBg),
								s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
								s.Radius(theme.RadiusLG),
							).Children(func() {
								renderMonthCalendarEvents(monthTime, locale, byDay, selectedKey, func(day time.Time) {
									state.selected.Set(day.Format("2006-01-02"))
									state.month.Set(day.Format("2006-01"))
								})
							})
							ui.Column().Style(
								s.Grow(1), s.MinWidth(s.Px(0)), s.Gap(theme.SpaceSM),
							).Children(func() {
								selectedLabel := selectedKey
								if parsed, err := time.ParseInLocation("2006-01-02", selectedKey, time.Local); err == nil {
									selectedLabel = formatLocalDate(parsed, locale)
								}
								ui.Text(a.tf(i18n.CalendarSelectedFormat, selectedLabel)).Style(
									s.FontSize(theme.FontSM), s.FontWeight(s.Semibold), s.SingleLine(true),
								)
								var selectedEvents []calendarEvent
								for _, ev := range cs.Events {
									for _, day := range calendarEventDayKeys(ev, time.Local) {
										if day == selectedKey {
											selectedEvents = append(selectedEvents, ev)
											break
										}
									}
								}
								if len(selectedEvents) == 0 {
									ui.Text(a.t(i18n.CalendarNoEvents)).Style(
										s.FontSize(theme.FontXS), muted, s.Wrap(true),
									)
								} else {
									for _, ev := range selectedEvents {
										ev := ev
										ui.Column().Style(
											s.Width(s.Fill), s.MinWidth(s.Px(0)), s.Padding(theme.SpaceSM, theme.SpaceMD),
											s.Gap(2), s.Background(theme.CardBg),
											s.BorderWidth(theme.Hairline), s.BorderColor(theme.BorderSubtle),
											s.Radius(theme.RadiusMD),
										).Children(func() {
											ui.Text(ev.Title).Style(
												s.Width(s.Fill), s.MinWidth(s.Px(0)), s.FontSize(theme.FontSM),
												s.FontWeight(s.Medium), s.Wrap(true),
											)
											ui.Text(formatCalendarEventWhen(ev, time.Local, locale)).Style(
												s.FontSize(theme.FontXS), muted, s.SingleLine(true),
											)
											if ev.Location != "" || ev.Project != "" {
												extra := strings.TrimSpace(strings.Join([]string{ev.Location, ev.Project}, " · "))
												ui.Text(extra).Style(
													s.FontSize(theme.FontXS), muted, s.SingleLine(true), s.Ellipsis("…"),
												)
											}
										})
									}
								}
								ui.Box().Style(s.Width(s.Fill), s.Height(theme.Hairline), s.Background(theme.BorderSubtle))
								a.renderCalendarUpcoming(cs, now, locale, 8)
							})
						})
					})
				})
			})
		})
	})
}

func cleanupCalendarViews(a *App) {
	calendarViewStates.Range(func(key, _ any) bool {
		if k, ok := key.(calendarViewKey); ok && k.app == a {
			calendarViewStates.Delete(key)
		}
		return true
	})
}
