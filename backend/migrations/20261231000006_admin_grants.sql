CREATE TABLE admin_grants (
    user_id    UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    is_super   BOOLEAN NOT NULL DEFAULT FALSE,
    modules    TEXT[] NOT NULL DEFAULT '{}',
    granted_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (modules <@ ARRAY['overview', 'models', 'merchants', 'quality', 'users', 'finance',
                            'notices', 'settings', 'logs']),
    CHECK (is_super OR cardinality(modules) > 0)
);

CREATE TRIGGER admin_grants_updated_at BEFORE UPDATE ON admin_grants FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE admin_grants IS '管理员权限，与 users.role = admin 同步；后台接口每次请求都以本表为准';
COMMENT ON COLUMN admin_grants.is_super IS '超级管理员，拥有全部权限并可管理其他管理员';
COMMENT ON COLUMN admin_grants.modules IS '普通管理员可用的后台模块；超级管理员为空数组';
COMMENT ON COLUMN admin_grants.granted_by IS '最近一次授权的操作人；迁移和命令行创建的为空';

INSERT INTO admin_grants (user_id, is_super) SELECT id, TRUE FROM users WHERE role = 'admin';

CREATE TABLE admin_grant_logs (
    id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    operator_id    UUID REFERENCES users(id) ON DELETE SET NULL,
    operator_email TEXT NOT NULL,
    target_id      UUID REFERENCES users(id) ON DELETE SET NULL,
    target_email   TEXT NOT NULL,
    action         TEXT NOT NULL CHECK (action IN ('granted', 'updated', 'revoked')),
    is_super       BOOLEAN NOT NULL,
    modules        TEXT[] NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE admin_grant_logs IS '管理员权限变更记录，只插入不修改';
COMMENT ON COLUMN admin_grant_logs.operator_email IS '操作时的操作人邮箱快照';
COMMENT ON COLUMN admin_grant_logs.target_email IS '操作时的被操作人邮箱快照';
COMMENT ON COLUMN admin_grant_logs.is_super IS '变更后的超级管理员标记；移除时为移除前的值';
COMMENT ON COLUMN admin_grant_logs.modules IS '变更后的模块；移除时为移除前的值';
