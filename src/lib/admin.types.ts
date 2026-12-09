export interface AdminConfig {
  SiteConfig: {
    SiteName: string;
    Announcement: string;
    SearchDownstreamMaxPage: number;
    SiteInterfaceCacheTime: number;
    ImageProxy: string;
    DoubanProxy: string;
    DisableYellowFilter: boolean;
  };
  UserConfig: {
    AllowRegister: boolean;
    Users: {
      username: string;
      role: 'user' | 'admin' | 'owner';
      banned?: boolean;
    }[];
  };
  SourceConfig: {
    key: string;
    name: string;
    api: string;
    detail?: string;
    /** 可选源类型标记，如 'shortdrama' 表示该源参与短剧专区聚合 */
    type?: string;
    from: 'config' | 'custom';
    disabled?: boolean;
  }[];
  /** 功能开关（可选段，缺省时全部视为开启，可由站长在后台关闭） */
  FeatureConfig?: {
    EnableShortDrama: boolean;
    EnableDoubanComments: boolean;
    EnableExternalPlayer: boolean;
  };
  CustomCategories: {
    name?: string;
    type: 'movie' | 'tv';
    query: string;
    from: 'config' | 'custom';
    disabled?: boolean;
  }[];
}

export interface AdminConfigResult {
  Role: 'owner' | 'admin';
  Config: AdminConfig;
}
