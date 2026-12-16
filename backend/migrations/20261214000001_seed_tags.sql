INSERT INTO tags (id, name, category, sort_order) VALUES
    ('tools',        '工具调用',   'capability', 10),
    ('reasoning',    '深度推理',   'capability', 20),
    ('coding',       '代码生成',   'capability', 30),
    ('vision',       '视觉理解',   'modality',   40),
    ('audio',        '原生音频',   'modality',   50),
    ('prompt-cache', '上下文缓存', 'feature',    60),
    ('long-context', '超长上下文', 'feature',    70),
    ('json-schema',  '结构化输出', 'feature',    80)
ON CONFLICT (id) DO NOTHING;
