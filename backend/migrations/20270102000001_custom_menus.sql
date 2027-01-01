CREATE TABLE custom_menus (
    id               UUID PRIMARY KEY,
    position         SMALLINT NOT NULL UNIQUE CHECK (position >= 0),
    name             TEXT NOT NULL,
    url              TEXT NOT NULL,
    audience         TEXT NOT NULL CHECK (audience IN ('all', 'merchant', 'admin')),
    open_mode        TEXT NOT NULL CHECK (open_mode IN ('embed', 'window')),
    hide_open_button BOOLEAN NOT NULL DEFAULT false,
    icon_svg         TEXT
);

COMMENT ON TABLE custom_menus IS '控制台侧边栏的自定义菜单，由管理员在系统设置中整体保存';
COMMENT ON COLUMN custom_menus.id IS '菜单 ID，保存时保持不变，用于内嵌页面的地址';
COMMENT ON COLUMN custom_menus.position IS '显示顺序，从 0 开始';
COMMENT ON COLUMN custom_menus.url IS '页面地址，必须为 https';
COMMENT ON COLUMN custom_menus.audience IS '可见角色：all 所有登录用户 / merchant 仅商户 / admin 仅管理员';
COMMENT ON COLUMN custom_menus.open_mode IS '打开方式：embed 在控制台内嵌显示 / window 新窗口打开';
COMMENT ON COLUMN custom_menus.hide_open_button IS '内嵌页面是否隐藏「新窗口打开」按钮';
COMMENT ON COLUMN custom_menus.icon_svg IS 'SVG 图标源码，前端只作为图片渲染；为空使用默认图标';

ALTER TABLE platform_settings ADD COLUMN redeem_shop_url TEXT;

COMMENT ON COLUMN platform_settings.redeem_shop_url IS '购买兑换码的店铺地址，为空时钱包页不显示购买按钮';
