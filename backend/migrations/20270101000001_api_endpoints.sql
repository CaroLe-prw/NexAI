CREATE TABLE api_endpoints (
    position SMALLINT PRIMARY KEY CHECK (position >= 0),
    name     TEXT NOT NULL,
    url      TEXT NOT NULL UNIQUE
);

CREATE UNIQUE INDEX api_endpoints_name_key ON api_endpoints (lower(name));

COMMENT ON TABLE api_endpoints IS '展示给用户的 API 端点列表，由管理员在系统设置中整体保存；为空时前端使用部署配置的网关地址';
COMMENT ON COLUMN api_endpoints.position IS '显示顺序，从 0 开始；0 为默认端点，用于文档与调用示例';
COMMENT ON COLUMN api_endpoints.name IS '端点名称，如 主线路';
COMMENT ON COLUMN api_endpoints.url IS '端点地址，只含协议、域名与端口，不带 /v1 和结尾斜杠';
