// SPDX-License-Identifier: Apache-2.0

package i18n

// Keys for the native Board and Calendar block views, and the System Info
// calendar's upcoming/offline states.
const (
	BlockBoard         Key = "block.board"
	BlockCalendar      Key = "block.calendar"
	BoardSubtitle      Key = "board.subtitle"
	BoardRefresh       Key = "board.refresh"
	BoardLoading       Key = "board.loading"
	BoardOffline       Key = "board.offline"
	BoardRetry         Key = "board.retry"
	BoardEmpty         Key = "board.empty"
	BoardWarnings      Key = "board.warnings"
	BoardMoveFormat    Key = "board.moveFormat"
	BoardAssigneeUser  Key = "board.assigneeUser"
	BoardAssigneeAgent Key = "board.assigneeAgent"
	BoardColumnTodo    Key = "board.columnTodo"
	BoardColumnDoing   Key = "board.columnDoing"
	BoardColumnDone    Key = "board.columnDone"
	BoardCardCount     Key = "board.cardCount"

	CalendarSubtitle       Key = "calendar.subtitle"
	CalendarRefresh        Key = "calendar.refresh"
	CalendarLoading        Key = "calendar.loading"
	CalendarOffline        Key = "calendar.offline"
	CalendarRetry          Key = "calendar.retry"
	CalendarToday          Key = "calendar.today"
	CalendarPrevMonth      Key = "calendar.prevMonth"
	CalendarNextMonth      Key = "calendar.nextMonth"
	CalendarSelectedFormat Key = "calendar.selectedFormat"
	CalendarEventsFormat   Key = "calendar.eventsFormat"
	CalendarNoEvents       Key = "calendar.noEvents"
	CalendarWarnings       Key = "calendar.warnings"

	SysinfoUpcoming        Key = "sysinfo.calendar.upcoming"
	SysinfoNoUpcoming      Key = "sysinfo.calendar.noUpcoming"
	SysinfoCalendarOffline Key = "sysinfo.calendar.offline"
	SysinfoCalendarRetry   Key = "sysinfo.calendar.retry"
)

func init() {
	register := func(locale string, entries map[Key]string) {
		if catalog[locale] == nil {
			catalog[locale] = map[Key]string{}
		}
		for key, text := range entries {
			catalog[locale][key] = text
		}
	}
	register(LocaleEnglish, map[Key]string{
		BlockBoard:         "Board",
		BlockCalendar:      "Calendar",
		BoardSubtitle:      "Project cards from .zeta/board",
		BoardRefresh:       "Refresh",
		BoardLoading:       "Loading board…",
		BoardOffline:       "Board unavailable — start zetacode serve",
		BoardRetry:         "Retry",
		BoardEmpty:         "No cards yet",
		BoardWarnings:      "%d files skipped",
		BoardMoveFormat:    "Move to %s",
		BoardAssigneeUser:  "User",
		BoardAssigneeAgent: "Agent",
		BoardColumnTodo:    "To do",
		BoardColumnDoing:   "Doing",
		BoardColumnDone:    "Done",
		BoardCardCount:     "%d cards",

		CalendarSubtitle:       "Project events from .zeta/calendar",
		CalendarRefresh:        "Refresh",
		CalendarLoading:        "Loading calendar…",
		CalendarOffline:        "Calendar unavailable — start zetacode serve",
		CalendarRetry:          "Retry",
		CalendarToday:          "Today",
		CalendarPrevMonth:      "Previous month",
		CalendarNextMonth:      "Next month",
		CalendarSelectedFormat: "Selected day: %s",
		CalendarEventsFormat:   "%d events",
		CalendarNoEvents:       "No events this month",
		CalendarWarnings:       "%d files skipped",

		SysinfoUpcoming:        "Upcoming",
		SysinfoNoUpcoming:      "No upcoming events",
		SysinfoCalendarOffline: "Calendar offline — start zetacode serve",
		SysinfoCalendarRetry:   "Retry",
	})
	register(LocaleChinese, map[Key]string{
		BlockBoard:         "任务板",
		BlockCalendar:      "日历",
		BoardSubtitle:      "来自 .zeta/board 的项目卡片",
		BoardRefresh:       "刷新",
		BoardLoading:       "正在加载任务板…",
		BoardOffline:       "任务板不可用 — 请启动 zetacode serve",
		BoardRetry:         "重试",
		BoardEmpty:         "还没有卡片",
		BoardWarnings:      "已跳过 %d 个文件",
		BoardMoveFormat:    "移动到 %s",
		BoardAssigneeUser:  "用户",
		BoardAssigneeAgent: "代理",
		BoardColumnTodo:    "待办",
		BoardColumnDoing:   "进行中",
		BoardColumnDone:    "已完成",
		BoardCardCount:     "%d 张卡片",

		CalendarSubtitle:       "来自 .zeta/calendar 的项目日程",
		CalendarRefresh:        "刷新",
		CalendarLoading:        "正在加载日历…",
		CalendarOffline:        "日历不可用 — 请启动 zetacode serve",
		CalendarRetry:          "重试",
		CalendarToday:          "今天",
		CalendarPrevMonth:      "上个月",
		CalendarNextMonth:      "下个月",
		CalendarSelectedFormat: "已选日期：%s",
		CalendarEventsFormat:   "%d 个日程",
		CalendarNoEvents:       "本月没有日程",
		CalendarWarnings:       "已跳过 %d 个文件",

		SysinfoUpcoming:        "即将到来",
		SysinfoNoUpcoming:      "没有即将到来的日程",
		SysinfoCalendarOffline: "日历离线 — 请启动 zetacode serve",
		SysinfoCalendarRetry:   "重试",
	})
}
