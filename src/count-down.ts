interface Options {
  /**
   * 主题：default 默认，transparent/透明 透明背景
   */
  theme?: string;
  /**
   * 日历类型：只显示指定类型的日历事件，多个类型用 / 分隔（如 节假日/生日），留空显示全部
   */
  calendarTypes?: string;
  /**
   * 布局模式：single/单列 单列，double/双列 双列（仅中号、大号及超大尺寸生效）
   */
  layout?: string;
}

interface Theme {
  /**
   * 小组件背景颜色，透明主题不设置
   */
  backgroundColor?: Color;
  /**
   * 日期标题颜色
   */
  dateTitleTextColor: Color;
  /**
   * 日期描述颜色
   */
  dateDescriptionTextColor: Color;
  /**
   * 天数文本颜色
   */
  daysTextColor: Color;
  /**
   * 天数单位文本颜色
   */
  daysUnitTextColor: Color;
  /**
   * 分割线颜色
   */
  lineColor: Color;
  /**
   * 空分割线颜色
   */
  emptyLineColor: Color;
}

async function render(options: Options = {}) {
  let widgetSize: WidgetFamily;
  // 获取当前小组件的尺寸
  if (config.runsInWidget) {
    widgetSize = config.widgetFamily || 'small';
  } else {
    // DEBUG
    widgetSize = 'large';
  }

  // 布局关键词：中英文统一映射为 single/double
  const layoutKeywords: Record<string, 'single' | 'double'> = {
    single: 'single',
    double: 'double',
    单列: 'single',
    双列: 'double',
  };

  // 主题关键词：中英文统一映射为主题键名
  const themeKeywords: Record<string, string> = {
    透明: 'transparent',
    transparent: 'transparent',
  };

  // 解析布局关键词，未命中返回 undefined
  function parseLayout(value?: string): 'single' | 'double' | undefined {
    const key = value?.trim().toLowerCase();
    return key ? layoutKeywords[key] : undefined;
  }

  // 小部件参数解析（中英文逗号分段，顺序无关）：
  // 1. 含 '=' 的段按 key=value 解析，key 与 Options 字段同名（calendarTypes/theme/layout）
  // 2. 命中布局/主题关键词（如 双列、透明）的段免 key
  // 3. 其余段合并为日历类型，多个类型用 / 分隔
  const segments =
    args.widgetParameter
      ?.trim()
      .split(/,|，/)
      .map(segment => segment.trim())
      .filter(Boolean) || [];
  const kvKeys = ['calendarTypes', 'theme', 'layout'] as const;
  type KvKey = (typeof kvKeys)[number];
  const widgetParams: Partial<Record<KvKey, string>> = {};
  const typeSegments: string[] = [];

  for (const segment of segments) {
    const eqIndex = segment.indexOf('=');
    if (eqIndex > 0) {
      const rawKey = segment.slice(0, eqIndex).trim().toLowerCase();
      const key = kvKeys.find(k => k.toLowerCase() === rawKey);
      const value = segment.slice(eqIndex + 1).trim();
      if (key) {
        const normalized = key === 'layout' ? parseLayout(value) : themeKeywords[value.trim().toLowerCase()];
        widgetParams[key] = normalized || value;
      }
    } else if (parseLayout(segment) !== undefined) {
      widgetParams.layout = parseLayout(segment);
    } else if (themeKeywords[segment.trim().toLowerCase()]) {
      widgetParams.theme = themeKeywords[segment.trim().toLowerCase()];
    } else {
      typeSegments.push(segment);
    }
  }

  // 每个参数按 widgetParameter > Options > 默认值 逐项覆盖
  const resolvedOptions: Options = { ...options, ...widgetParams };

  function getConfig<K extends keyof Options>(prop: K, defaultValue: Options[K]) {
    return resolvedOptions[prop] || defaultValue;
  }

  // 日历类型：显式 kv 优先，其次未识别段落，再回落 Options，默认显示全部
  const calendarTypes = widgetParams.calendarTypes || typeSegments.join('/') || resolvedOptions.calendarTypes || '';

  // 布局模式：默认单列
  const layout: 'single' | 'double' = parseLayout(resolvedOptions.layout) ?? 'single';

  // 双列布局仅中号、大号及超大尺寸生效，小号保持单列
  const isDoubleLayout = layout === 'double' && widgetSize !== 'small';

  // 不同尺寸的要展示的行数
  const sizeConfig: Record<WidgetFamily, number> = {
    small: 3,
    medium: 3,
    large: 7,
    extraLarge: 7,
    extraLargePortrait: 11,
  };

  const displayCount: number = sizeConfig[widgetSize] * (isDoubleLayout ? 2 : 1);

  const defaultTheme: Theme = {
    backgroundColor: Color.dynamic(new Color('#FFFFFF'), new Color('#1c1c1c')),
    dateTitleTextColor: Color.dynamic(new Color('#000000'), new Color('#FFFFFF')),
    dateDescriptionTextColor: Color.dynamic(new Color('#979797'), new Color('#8e8e8e')),
    daysTextColor: Color.dynamic(new Color('#000000'), new Color('#FFFFFF')),
    daysUnitTextColor: Color.dynamic(new Color('#979797'), new Color('#8e8e8e')),
    lineColor: new Color('#8C8C8C', 0.2),
    emptyLineColor: new Color('#ffffff', 0),
  };

  const themes: Record<string, Theme> = {
    default: defaultTheme,
    transparent: {
      ...defaultTheme,
      // 透明背景透出桌面壁纸（iOS 27.2+），不设置背景颜色
      backgroundColor: undefined,
      dateDescriptionTextColor: new Color('#FFFFFF'),
      daysUnitTextColor: new Color('#FFFFFF'),
      lineColor: new Color('#FFFFFF', 0.2),
    },
  };

  const themeName = getConfig('theme', 'default')!;
  const currentTheme = themes[themeName] || themes.default;

  // 格式化日期
  function formatDate(date: Date, format: string): string {
    const formatter = new DateFormatter();
    formatter.dateFormat = format;
    return formatter.string(date);
  }

  // 计算距离目标日期的天数
  function getDaysUntilTargetDate(targetDate: Date): number {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // 计算天数差
    const diffTime = targetDate.getTime() - today.getTime();
    const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

    return diffDays;
  }

  // 格式化日期显示
  function formatDateToWeekDay(date: Date): string {
    const days = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    const dayName = days[date.getDay()];
    const monthName = (date.getMonth() + 1).toString().padStart(2, '0');
    const day = date.getDate().toString().padStart(2, '0');
    const year = date.getFullYear();
    const format = `yyyy/MM/dd${widgetSize === 'small' ? '' : ', EEEE'}`;
    return formatDate(date, format);
  }

  // 获取目标日期
  function getTargetDate(dateStr: string): Date | null {
    try {
      const [year, month, day] = dateStr.split('-').map(Number);
      return new Date(year, month - 1, day);
    } catch (error) {
      return null;
    }
  }

  function groupBy(data: any[], key: string) {
    return data.reduce((acc, item) => {
      acc[item[key]] = acc[item[key]] || [];
      acc[item[key]].push(item);
      return acc;
    }, {});
  }

  function getCalshowUrl(date: Date) {
    const now = Math.floor(date.getTime() / 1000);
    // 2001-01-01 00:00:00
    const start = 978307200;
    return `calshow:${now - start}`;
  }

  async function getCalendarData() {
    const calendars = await Calendar.forEvents();

    // 获取当前日期后 12 个月内的数据
    const start = new Date();
    const end = new Date();
    end.setMonth(end.getMonth() + 12);

    const events = await CalendarEvent.between(start, end, calendars);
    const data = events
      .map(event => {
        // 小号只显示年月日，双列显示到星期，单列中/大号按「日期 星期 时间」显示
        const dateFormat =
          widgetSize === 'small'
            ? 'yyyy/MM/dd'
            : isDoubleLayout
              ? 'yyyy/MM/dd EEEE'
              : `yyyy/MM/dd EEEE${event.isAllDay ? '' : ' HH:mm'}`;
        const dateStr = formatDate(event.startDate, dateFormat);
        return {
          name: event.title,
          date: event.startDate,
          dateStr,
          isEmpty: false,
          type: event.calendar.title,
          color: '#' + event.calendar.color.hex,
          // 定位到事件
          eventUrl: `x-apple-calevent://${event.identifier.replace(/:/g, '/')}`,
          // 定位到天
          calshowUrl: getCalshowUrl(event.startDate),
        };
      })
      .filter(v => {
        // 过滤掉特殊节假日日期，节日名中含有中文括号的
        if (v.type === '中国大陆节假日' && /（|）/.test(v.name)) {
          return false;
        }
        return true;
      })
      .filter(v => {
        // 过滤出指定类型的日历事件
        if (calendarTypes.trim().length > 0) {
          const types = calendarTypes.split('/');
          return types.includes(v.type);
        }
        return true;
      });
    return data;
  }

  const calendarData = await getCalendarData();

  // 创建小组件
  const widget = new ListWidget();
  // 设置背景颜色，透明主题不设置，避免干扰透明样式
  if (currentTheme.backgroundColor) {
    widget.backgroundColor = currentTheme.backgroundColor;
  }
  // 透明主题透出桌面壁纸（iOS 27.2+）
  if (themeName === 'transparent') {
    widget.backgroundStyle = 'transparent';
  }
  // 设置间距
  widget.spacing = 8;

  // 获取指定位置的日期数据，不足时补空
  function getDayItem(index: number) {
    return calendarData[index] || { name: '', date: '', isEmpty: true, eventUrl: '', calshowUrl: '' };
  }

  type DayItem = ReturnType<typeof getDayItem>;

  // 渲染单个倒计时项：左侧标题和日期，右侧天数
  function renderItem(parent: WidgetStack, day: DayItem) {
    // 左侧内容区域（垂直布局）
    const leftContent = parent.addStack();
    leftContent.layoutVertically();
    leftContent.spacing = 1;
    // 打开日历事件
    if (day.eventUrl) {
      leftContent.url = day.eventUrl;
    }

    // 标题行
    const titleRow = leftContent.addStack();
    titleRow.layoutHorizontally();
    titleRow.spacing = 2;

    // 日期名称
    const titleText = titleRow.addText(day.name);
    titleText.font = Font.mediumRoundedSystemFont(14);
    titleText.textColor = day.color ? new Color(day.color) : currentTheme.dateTitleTextColor;
    titleText.lineLimit = 1;

    // 日期行
    const dateRow = leftContent.addStack();
    dateRow.layoutHorizontally();
    dateRow.spacing = 2;

    // 日期文本
    const dateText = dateRow.addText(day.isEmpty ? ' ' : day.dateStr);
    dateText.font = Font.mediumRoundedSystemFont(10);
    dateText.textColor = currentTheme.dateDescriptionTextColor;
    dateText.lineLimit = 1;

    // 添加弹性间隔，将右侧内容推到右边
    parent.addSpacer();

    // 右侧天数倒计时区域
    const rightContent = parent.addStack();
    rightContent.layoutHorizontally();
    rightContent.bottomAlignContent();
    rightContent.spacing = 2;

    // 计算天数
    const daysLeft = day.isEmpty ? ' ' : getDaysUntilTargetDate(day.date);
    // 天数数字
    const daysStack = rightContent.addStack();
    daysStack.spacing = 2;
    daysStack.topAlignContent();

    const daysText = daysStack.addText(daysLeft.toString());
    daysText.font = Font.mediumRoundedSystemFont(24);
    daysText.textColor = day.color ? new Color(day.color) : currentTheme.daysTextColor;
    daysText.rightAlignText();

    const dayStack = rightContent.addStack();
    dayStack.setPadding(0, 0, 4, 0);

    if (!day.isEmpty) {
      const dayText = dayStack.addText('天');
      dayText.font = Font.mediumRoundedSystemFont(10);
      dayText.textColor = currentTheme.daysUnitTextColor;
      dayText.rightAlignText();
    }
  }

  // 绘制分割线：弹性撑满整列宽度，用背景色代替图片；格子为空时使用透明分割线
  function renderDivider(parent: ListWidget | WidgetStack, day: DayItem) {
    const splitLineStack = parent.addStack();
    splitLineStack.layoutHorizontally();
    splitLineStack.addSpacer();
    splitLineStack.backgroundColor = day.isEmpty ? currentTheme.emptyLineColor : currentTheme.lineColor;
    splitLineStack.setPadding(0.5, 0, 0.5, 0);
  }

  if (isDoubleLayout) {
    // 两列布局：从左到右、从上到下排列
    // 两列之间的间距
    const columnGap = 12;
    const rows = displayCount / 2;
    for (let row = 0; row < rows; row++) {
      // 创建行容器（水平布局）
      const gridRow = widget.addStack();
      gridRow.layoutHorizontally();

      const leftDay = getDayItem(row * 2);
      const rightDay = getDayItem(row * 2 + 1);

      // 左列格子（垂直布局：内容 + 独立分割线）
      const leftCell = gridRow.addStack();
      leftCell.layoutVertically();
      leftCell.spacing = 8;

      const leftItem = leftCell.addStack();
      leftItem.layoutHorizontally();
      renderItem(leftItem, leftDay);

      // 绘制分割线
      if (row < rows - 1) {
        renderDivider(leftCell, leftDay);
      }

      // 两列之间的固定间距
      gridRow.addSpacer(columnGap);

      // 右列格子（垂直布局：内容 + 独立分割线）
      const rightCell = gridRow.addStack();
      rightCell.layoutVertically();
      rightCell.spacing = 8;

      const rightItem = rightCell.addStack();
      rightItem.layoutHorizontally();
      renderItem(rightItem, rightDay);

      // 绘制分割线
      if (row < rows - 1) {
        renderDivider(rightCell, rightDay);
      }
    }
  } else {
    for (let i = 0; i < displayCount; i++) {
      const day = getDayItem(i);
      // 创建行容器（水平布局）
      const row = widget.addStack();
      row.layoutHorizontally();
      renderItem(row, day);

      // 绘制分割线
      if (i < displayCount - 1) {
        renderDivider(widget, day);
      }
    }
  }

  if (config.runsInWidget) {
    // 在小组件中运行
    Script.setWidget(widget);
  } else if (config.runsInApp) {
    // 在 Scriptable 应用中运行
    if (widgetSize === 'small') {
      widget.presentSmall();
    } else if (widgetSize === 'medium') {
      widget.presentMedium();
    } else if (widgetSize === 'large') {
      widget.presentLarge();
    } else if (widgetSize === 'extraLarge') {
      widget.presentExtraLarge();
    } else if (widgetSize === 'extraLargePortrait') {
      widget.presentExtraLargePortrait();
    }
  }
  Script.complete();
}

export { render };
