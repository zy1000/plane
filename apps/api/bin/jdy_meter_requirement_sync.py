#!/usr/bin/env python
"""简道云电表产品需求明细 → PMS 产品研发需求（硬件及结构）一次性批量迁移脚本。

在 apps/api 目录（正式环境容器里是 /code）下执行：

    # 1) 默认 dry-run 预演（只读：不修改数据库、不上传对象存储）
    python bin/jdy_meter_requirement_sync.py --workspace kfcd

    #    可选：在 dry-run 中顺带校验图片 URL 可下载性并导出详细变更报告
    python bin/jdy_meter_requirement_sync.py --workspace kfcd --check-images --report /tmp/jdy_meter_sync_preview.csv

    #    可选：只同步指定的 KF 产品（可多次传入或逗号分隔）
    python bin/jdy_meter_requirement_sync.py --workspace kfcd --kf KF11A335,KF13A356,KF13A471

    # 2) 确认预演结果无误后，加 --commit 正式落库
    python bin/jdy_meter_requirement_sync.py --workspace kfcd --commit --report /tmp/jdy_meter_sync_result.csv

业务规则（经需求方确认）：
    1. 数据源：
       - 简道云电表产品需求主表：app=6746712c560703597e23e1a4, entry=6761385c0835a64d7b3e8288
         仅读取本单产品 KF 号字段 _widget_1739004917187（按逗号/顿号/分号/+/空白拆分，排除参考单字段 _widget_1739112377304）。
         同一 KF 号命中多张 PR 单时，按「状态优先级（已评审 > 已修订 > 其他 > 草稿）+ updateTime 最新」选定主表记录。
       - 简道云电表需求明细表：app=6746712c560703597e23e1a4, entry=6790c08bd83baa72f030f8a3
         按主表 _id == 明细表 _widget_1737540075203 精确关联拉取（规避个别历史单 PR 号错填问题）。
    2. 目标范围：
       - 仅处理目标工作区中存在且产品大类（product_template）为「电表」、非产品集（is_set=False）的产品。
       - 空产品不自动从标准需求库导入，仅更新产品下已导入的「硬件及结构研发需求」子表单「需求参数」中能匹配到的行。
       - 同一简道云单据含多个电表 KF 号时，所有已导入需求的电表产品均会同步。
       - 处于「评审中 / 删除待审批」（pending_change_item 非空）或「已关闭」（status=closed）的需求条目跳过并记录。
    3. 映射与四列字段迁移：
       - 301 条「(参数编号, 参数名) → 简道云 SMPR 编号」严格一一对应（基于 24260-101 附件并已按简道云实际修正 14 处错配/漏配），
         匹配时自动去除参数编号首尾空白与前导反引号（兼容 `SMH039-02），并通过参数名区分重复编号（SMS010-10 / SMS011-11）。
       - 仅迁移 4 列：
         * BU需求描述（_widget_1741779364169，为空时兜底早期字段 _widget_1739961770958）→ 需求描述-BU（rule_value，按规则定形状但跳过阻断校验）
         * 研发需求描述（_widget_1741779364170）→ 需求描述-研发（rule_value，同上）
         * 客户原始需求描述（_widget_1739007100009）→ 客户原始需求描述（rich_text）
         * 备注（_widget_1737538635867）+ 图片（_widget_1737539390856）→ 备注（rich_text：文字在前，图片转存系统 FileAsset 后放最后）
       - 默认简道云为空的列保留本系统原值（防止误清手工补录数据）；加 --overwrite-empty 可强制清空。
    4. 幂等性：
       - 图片按 (workspace, product, external_source, product_id:jdy_file_key) 幂等复用 FileAsset，不重复上传；
       - 仅当某条需求的 data 确实发生变化时才落库并递增 version。
"""

import argparse
import copy
import csv
import hashlib
import os
import re
import struct
import sys
import time
import uuid
from collections import defaultdict
from urllib.parse import parse_qs, urlparse

import requests

# ---------------------------------------------------------------------------
# 简道云常量
# ---------------------------------------------------------------------------

JDY_APP_ID = "6746712c560703597e23e1a4"
JDY_MAIN_ENTRY_ID = "6761385c0835a64d7b3e8288"
JDY_DETAIL_ENTRY_ID = "6790c08bd83baa72f030f8a3"

# 主表字段
MAIN_FIELD_PR_NO = "_widget_1734424255981"
MAIN_FIELD_KF_CODES = "_widget_1739004917187"  # 本单产品 KF 号（勿用参考单字段 _widget_1739112377304）
MAIN_FIELD_STATUS = "_widget_1739965101488"

# 明细表字段
DETAIL_FIELD_PARENT_ID = "_widget_1737540075203"
DETAIL_FIELD_PR_NO = "_widget_1739963890320"
DETAIL_FIELD_SMPR_CODE = "_widget_1737538635858"
DETAIL_FIELD_BU_DESC = "_widget_1741779364169"
DETAIL_FIELD_BU_DESC_LEGACY = "_widget_1739961770958"
DETAIL_FIELD_RD_DESC = "_widget_1741779364170"
DETAIL_FIELD_CUST_DESC = "_widget_1739007100009"
DETAIL_FIELD_REMARK_TEXT = "_widget_1737538635867"
DETAIL_FIELD_REMARK_IMAGES = "_widget_1737539390856"

# 目标需求类型与字段中文名
TARGET_PRODUCT_TEMPLATE_NAME = "电表"
TARGET_REQUIREMENT_TYPE_NAME = "硬件及结构研发需求"
FORM_FIELD_NAME = "需求参数"
SUBFIELD_PARAM_NO = "参数编号"
SUBFIELD_PARAM_NAME = "参数名"
SUBFIELD_RULE = "取值范围"
SUBFIELD_BU_DESC = "需求描述-BU"
SUBFIELD_RD_DESC = "需求描述-研发"
SUBFIELD_CUST_DESC = "客户原始需求描述"
SUBFIELD_REMARK = "备注"

EXTERNAL_SOURCE = "jiandaoyun_meter_req"
KF_SPLIT_RE = re.compile(r"[,，、;+\s]+")
MAX_IMAGE_DISPLAY_WIDTH = 800

MAIN_STATUS_PRIORITY = {
    "已评审": 3,
    "已修订": 2,
    "草稿": 0,
}

# 301 条经简道云实测核对修正的「(参数编号, 参数名, 简道云 SMPR 编号)」一一对应表
PARAM_SMPR_MAPPINGS = (
    ('SMH001-01', '电表类型', 'SMPR001'),
    ('SMH001-02', '设计寿命(年)', 'SMPR030'),
    ('SMH001-03', '接线方式', 'SMPR002'),
    ('SMH001-04', '脉冲常数', 'SMPR028'),
    ('SMH001-05', '有功精度', 'SMPR026'),
    ('SMH001-06', '无功精度', 'SMPR027'),
    ('SMH002-01', '额定电压 Un (V)', 'SMPR014'),
    ('SMH002-02', '电压范围-低电压(相对Un的百分比)', 'SMPR015'),
    ('SMH002-03', '电压范围-高电压(相对Un的百分比)', 'SMPR016'),
    ('SMH002-04', '极限高压电压(V)', 'SMPR017'),
    ('SMH002-05', '极限高压时长(h)', 'SMPR018'),
    ('SMH002-06', '极限低压电压 (V)', 'SMPR019'),
    ('SMH002-07', '基本电流 Ib (A)', 'SMPR020'),
    ('SMH002-08', '最大电流 Imax (A)', 'SMPR021'),
    ('SMH002-09', '启动电流 (Ib的百分比)', 'SMPR022'),
    ('SMH002-10', '最小电流 (Ib的百分比)', 'SMPR023'),
    ('SMH002-11', '频率(Hz)', 'SMPR024'),
    ('SMH002-12', '频率范围', 'SMPR025'),
    ('SMH003-01', '正常工作温度范围-低温(℃)', 'SMPR003'),
    ('SMH003-02', '正常工作温度范围-高温(℃)', 'SMPR004'),
    ('SMH003-03', '极限工作温度范围-低温(℃)', 'SMPR005'),
    ('SMH003-04', '极限工作温度范围-高温(℃)', 'SMPR006'),
    ('SMH003-05', '存储温度范围-低温(℃)', 'SMPR007'),
    ('SMH003-06', '存储温度范围-高温(℃)', 'SMPR008'),
    ('SMH003-07', '最大湿度(R.H.)', 'SMPR009'),
    ('SMH003-08', '目标市场年平均温度(℃)', 'SMPR010'),
    ('SMH003-09', '目标市场年平均湿度(℃)', 'SMPR011'),
    ('SMH004-01', '火线采样类型', 'SMPR031'),
    ('SMH004-02', '计量是否必须隔离', 'SMPR032'),
    ('SMH004-03', '电表功耗不计量', 'SMPR033'),
    ('SMH004-04', '计量精度自检测功能', 'SMPR034'),
    ('SMH005-01', '零线计量', 'SMPR035'),
    ('SMH005-02', '零线采样类型', 'SMPR036'),
    ('SMH005-03', '是否需要抗直流分量', 'SMPR037'),
    ('SMH005-04', '掉零线计量功能', 'SMPR038'),
    ('SMH006-01', 'S级电能质量分析功能', 'SMPR039'),
    ('SMH006-02', '故障录波检测功能', 'SMPR040'),
    ('SMH007-01', 'LCD类型', 'SMPR043'),
    ('SMH007-02', '背光', 'SMPR044'),
    ('SMH007-03', '背光颜色(白/绿/橙/蓝)', 'SMPR045'),
    ('SMH007-04', '最小显示区域高 (mm)', 'SMPR046'),
    ('SMH007-05', '最小显示区域宽 (mm)', 'SMPR047'),
    ('SMH007-06', '可视角度 - 俯视角度(从垂直LCD方向俯视的最大角度）', 'SMPR048'),
    ('SMH007-07', '可视角度 - 仰视角度(从垂直LCD方向仰视的最大角度）', 'SMPR049'),
    ('SMH007-08', '直视最大可视距离 (m)', 'SMPR050'),
    ('SMH007-09', '电量数字位数', 'SMPR051'),
    ('SMH007-10', '电量数字最小高 (mm)', 'SMPR052'),
    ('SMH007-11', '电量数字最小宽 (mm)', 'SMPR053'),
    ('SMH007-12', 'OBIS字符最小个数', 'SMPR054'),
    ('SMH007-13', 'OBIS字符最小高 (mm)', 'SMPR055'),
    ('SMH007-14', 'OBIS字符最小宽 (mm)', 'SMPR056'),
    ('SMH007-15', '液晶的固定符号，包含特殊字符', 'SMPR057'),
    ('SMH007-16', '最大小数位数', 'SMPR058'),
    ('SMH007-17', 'LCD支架(COG单边管脚需要 / COB双边管脚可不要)', 'SMPR059'),
    ('SMH008-01', 'Pulse LED1，默认红色', 'SMPR060'),
    ('SMH008-02', 'Pulse LED2，默认红色', 'SMPR061'),
    ('SMH008-03', 'Relay LED', 'SMPR062'),
    ('SMH008-04', 'Communication Status  LED，默认基表上', 'SMPR063'),
    ('SMH008-05', 'Alarm LED', 'SMPR064'),
    ('SMH008-06', 'Credit LED', 'SMPR065'),
    ('SMH008-07', '通信模块-LED 1 状态', 'SMPR066'),
    ('SMH008-08', '通信模块-LED 2 通信发送', 'SMPR067'),
    ('SMH008-09', '通信模块-LED 3 通信接收', 'SMPR068'),
    ('SMH008-10', '其他灯(数量，颜色对应的状态)', 'SMPR069'),
    ('SMH009-01', 'RFID标签', 'SMPR041'),
    ('SMH009-02', 'RFID标签位置', 'SMPR042'),
    ('SMH010-01', '内置电池 – 1', 'SMPR070'),
    ('SMH010-02', '内置电池 – 2 (RTC only)', 'SMPR071'),
    ('SMH010-03', '电池类型', 'SMPR072'),
    ('SMH010-04', '电池寿命', 'SMPR073'),
    ('SMH010-05', '掉电状态下，电池维持RTC时长(月)', 'SMPR074'),
    ('SMH046-01', '是否需要外置电池', 'SMPR076'),
    ('SMH046-02', '外置电池容量(mAh)', 'SMPR077'),
    ('SMH046-03', '外置电池 – 独立铅封', 'SMPR078'),
    ('SMH046-04', '外置电池插拔检测', 'SMPR079'),
    ('SMH046-05', '电池绝缘片', 'SMPR080'),
    ('SMH046-06', '独立电池仓', 'SMPR081'),
    ('SMH011-01', '掉电显示', 'SMPR082'),
    ('SMH011-02', '掉电红外通信', 'SMPR083'),
    ('SMH011-03', '掉电磁场检测', 'SMPR084'),
    ('SMH011-04', '掉电移动检测', 'SMPR085'),
    ('SMH011-05', '掉电电流检测', 'SMPR086'),
    ('SMH011-06', '掉电其他检测(写明关键信息)', 'SMPR087'),
    ('SMH012-01', '超级电容掉电维持RTC及掉电下的事件检测的天数', 'SMPR075'),
    ('SMH013-01', '上电情况下，RTC精度(秒/天)', 'SMPR088'),
    ('SMH013-02', '掉电更换外置电池，RTC不丢失', 'SMPR089'),
    ('SMH014-01', '红外类型', 'SMPR090'),
    ('SMH014-02', '最大波特率 (bps)', 'SMPR091'),
    ('SMH014-03', '红外是否需要硬件铅封', 'SMPR092'),
    ('SMH014-04', '红外头吸力试验(贴紧5N/2mm处1.5N/翻转不脱落)', 'SMPR093'),
    ('SMH014-05', '客户定制红外通讯端口固定方式', 'SMPR094'),
    ('SMH015-01', '数量', 'SMPR095'),
    ('SMH015-02', '串行口类型', 'SMPR096'),
    ('SMH015-03', '接口端子类型', 'SMPR097'),
    ('SMH015-04', '接口用途', 'SMPR098'),
    ('SMH015-05', 'Master是否要自组网', 'SMPR099'),
    ('SMH015-06', '最大波特率 (bps)', 'SMPR100'),
    ('SMH015-07', '端子接口是否带胶塞', 'SMPR101'),
    ('SMH015-08', '是否要带5V电源输出', 'SMPR102'),
    ('SMH016-01', '数量', 'SMPR201'),
    ('SMH016-02', '最大通信速率(Mbps)', 'SMPR202'),
    ('SMH017-01', 'KEYPAD', 'SMPR203'),
    ('SMH017-02', 'IC卡接口', 'SMPR204'),
    ('SMH017-03', 'NFC卡接口', 'SMPR205'),
    ('SMH017-04', 'Credit LED', 'SMPR206'),
    ('SMH017-05', 'Relay Status LED', 'SMPR207'),
    ('SMH017-06', 'Alarm LED', 'SMPR208'),
    ('SMH017-07', 'VTC(MC171)接口', 'SMPR209'),
    ('SMH017-08', '蜂鸣器', 'SMPR210'),
    ('SMH018-01', 'STS', 'SMPR211'),
    ('SMH018-02', 'CTS', 'SMPR212'),
    ('SMH019-01', 'DLMS security suite', 'SMPR277'),
    ('SMH020-01', 'MCU资源预留百分比', 'SMPR278'),
    ('SMH021-01', '存储预留百分比', 'SMPR279'),
    ('SMH022-01', '电池低电量检测', 'SMPR231'),
    ('SMH022-02', '负载端电压检测Z-Load', 'SMPR232'),
    ('SMH022-03', 'Sag检测', 'SMPR233'),
    ('SMH022-04', 'Swell检测', 'SMPR234'),
    ('SMH022-05', 'Flicker检测：IEC 61000-4-30 S级', 'SMPR235'),
    ('SMH022-06', '电表腔体湿度检测', 'SMPR236'),
    ('SMH022-07', '端子温度检测', 'SMPR237'),
    ('SMH022-08', '变压器温度检测', 'SMPR238'),
    ('SMH023-01', '面壳开盖检测(含停电)', 'SMPR213'),
    ('SMH023-02', '尾盖开盖检测(含停电)', 'SMPR214'),
    ('SMH023-03', '通信模块盒开盖检测(含停电)', 'SMPR215'),
    ('SMH023-04', '拔通信模块检测', 'SMPR216'),
    ('SMH023-05', '外置电池插拔检测(含停电)', 'SMPR217'),
    ('SMH023-06', '磁场检测', 'SMPR218'),
    ('SMH023-07', '磁场检测强度(mT)', 'SMPR219'),
    ('SMH023-08', '磁场检测方向', 'SMPR220'),
    ('SMH023-09', '电流bypass', 'SMPR221'),
    ('SMH023-10', '火零线反接', 'SMPR222'),
    ('SMH023-11', 'MCU高温检测', 'SMPR223'),
    ('SMH023-12', 'ESD检测', 'SMPR224'),
    ('SMH023-13', '高压场攻击检测(35kV,射频场)', 'SMPR225'),
    ('SMH023-14', '零线干扰', 'SMPR226'),
    ('SMH023-15', '掉零线检测(三相表)', 'SMPR227'),
    ('SMH023-16', '外部CT开路事件检测', 'SMPR228'),
    ('SMH023-17', '直流磁场干扰', 'SMPR229'),
    ('SMH023-18', '移动检测', 'SMPR230'),
    ('SMH024-01', '是否要求谐波检测', 'SMPR239'),
    ('SMH024-02', '最大分次谐波次数', 'SMPR240'),
    ('SMH024-03', '谐波计量精度等级', 'SMPR241'),
    ('SMH025-01', '火线主继电器', 'SMPR242'),
    ('SMH025-02', '零线主继电器', 'SMPR243'),
    ('SMH025-03', '火零线继电器是否要求一体', 'SMPR244'),
    ('SMH025-04', '是否支持掉电拉闸', 'SMPR245'),
    ('SMH025-05', '是否支持上电合闸', 'SMPR246'),
    ('SMH025-06', '继电器状态检测', 'SMPR247'),
    ('SMH025-07', '继电器状态检测 - 三相表三相同时检测', 'SMPR248'),
    ('SMH025-08', '最大过载工作电流 (A)', 'SMPR249'),
    ('SMH025-09', '最大过载工作电流持续时间(分钟)', 'SMPR250'),
    ('SMH025-10', '主继电器 UC等级要求', 'SMPR251'),
    ('SMH025-11', '主继电器第三方UC认证要求', 'SMPR252'),
    ('SMH025-12', '是否需要磁场免疫', 'SMPR253'),
    ('SMH025-13', '继电器动作使能，物理开关', 'SMPR254'),
    ('SMH026-01', '辅助继电器数量', 'SMPR255'),
    ('SMH026-02', '辅助继电器输出端的电压(V)', 'SMPR256'),
    ('SMH026-03', '辅助继电器输出端的电流(mA)', 'SMPR257'),
    ('SMH026-04', '辅助继电器端子类型', 'SMPR258'),
    ('SMH026-05', '是否需要磁场免疫', 'SMPR259'),
    ('SMH027-01', '电脉冲输出端子数量', 'SMPR260'),
    ('SMH027-02', '数字输入DI数量', 'SMPR261'),
    ('SMH027-03', '数字输出DO数量', 'SMPR262'),
    ('SMH027-04', '除辅助继电器、RS-485以外的其它辅助端子的端子类型', 'SMPR263'),
    ('SMH028-01', '模拟输入数量', 'SMPR264'),
    ('SMH028-02', '模拟输入电压要求(V)', 'SMPR265'),
    ('SMH028-03', '模拟输入电流要求(mA)', 'SMPR266'),
    ('SMH028-04', '模拟输出数量', 'SMPR267'),
    ('SMH028-05', '模拟输出电压要求(V)', 'SMPR268'),
    ('SMH028-06', '模拟输出电流要求(mA)', 'SMPR269'),
    ('SMH028-07', '辅助电源AC隔离输入', 'SMPR270'),
    ('SMH028-08', '辅助电源DC非隔离输入', 'SMPR271'),
    ('SMH028-09', '其他控制接口(数量，关键信息)', 'SMPR272'),
    ('SMH028-10', '辅助电源输出要求', 'SMPR273'),
    ('SMH028-11', '辅助电源输出是否要隔离', 'SMPR274'),
    ('SMH028-12', '辅助电源输入要求', 'SMPR275'),
    ('SMH028-13', '辅助电源输入电压要求(V)', 'SMPR276'),
    ('SMH029-01', '磁场免疫的磁铁尺寸', 'SMPR280'),
    ('SMH029-02', '高压(VAC)', 'SMPR281'),
    ('SMH029-03', '脉冲耐压 (6kV -> 12kV)', 'SMPR282'),
    ('SMH029-04', '浪涌 (4kV -> 6/10kV)', 'SMPR283'),
    ('SMH029-05', 'ESD (8/15kV - > 35kV)', 'SMPR284'),
    ('SMH029-06', '电警棍(KV)', 'SMPR285'),
    ('SMH030-01', '质保期', 'SMPR354'),
    ('SMH030-02', '年失效率', 'SMPR355'),
    ('SMH030-03', '累计失效率(生命周期内)', 'SMPR356'),
    ('SMH031-01', '产品到厂FAT验收', 'SMPR357'),
    ('SMH031-02', '备品备件比例', 'SMPR358'),
    ('SMH031-03', '惩罚条款', 'SMPR359'),
    ('SMH032-01', '质量体系要求（当前公司体系不满足要求）', 'SMPR360'),
    ('SMH034-02', 'IEC 62052-21\n适用范围：费率和负控设备', 'SMPR364'),
    ('SMH035-01', 'EN 50470-1:2006+A1:2018', 'SMPR361'),
    ('SMH035-02', 'EN 50470-3:2022', 'SMPR362'),
    ('SMH036-01', 'IEC 62052-11:2020', 'SMPR363'),
    ('SMH036-02', 'IEC 62052-31 2015\n适用范围：安全要求', 'SMPR365'),
    ('SMH036-03', 'IEC 62053-21\n适用范围：静止式有功电能表 (1级和2级)', 'SMPR366'),
    ('SMH036-04', 'IEC 62053-22\n适用范围：静止式有功电能表 (0.2S级和0.5S级)', 'SMPR367'),
    ('SMH036-05', 'IEC 62053-23\n适用范围：静止式无功电能表 (2级和3级)', 'SMPR368'),
    ('SMH036-06', 'IEC 62053-24\n适用范围：静止式无功电能表 (0.5S,1S和1级)', 'SMPR369'),
    ('SMH036-07', 'IEC 62054-21\n适用范围：Particular requirements for time switches', 'SMPR370'),
    ('SMH036-08', 'IEC 62055-31\n适用范围：静止式有功电能付费电表', 'SMPR371'),
    ('SMH036-09', 'IEC62059-31-1:2008电计量设备.可靠性.第31-1部分:增加可靠性测试.提高温度和湿度', 'SMPR372'),
    ('SMH036-10', 'IEC62059-41:2006电计量设备.可靠性.第41部分:可靠性预测', 'SMPR374'),
    ('SMH036-11', 'IEC 62059-32-1\n适用范围：耐久性Durability', 'SMPR373'),
    ('SMH036-12', 'RoHS', 'SMPR375'),
    ('SMH036-13', 'REACH', 'SMPR376'),
    ('SMH036-14', 'WEEE', 'SMPR377'),
    ('SMH036-15', 'CISPR 32: 2015\n适用范围：发射要求 Emission requirements', 'SMPR378'),
    ('SMH036-16', 'OIML R 46-1/-2\n适用范围：Active electrical energy meters.\nPart 1: Metrological and technical requirements\nPart 2: Metrological controls and performance tests', 'SMPR379'),
    ('SMH037-01', 'GB/T 17215.211-2021', 'SMPR380'),
    ('SMH037-02', 'GB/T 17215.321-2021', 'SMPR381'),
    ('SMH037-03', 'GB/T 17215.323-2022', 'SMPR382'),
    ('SMH037-04', 'GB/T 17215.324-2022', 'SMPR383'),
    ('SMH037-05', '其他标准', 'SMPR384'),
    ('SMH038-01', '类型', 'SMPR389'),
    ('SMH038-02', '认证机构', 'SMPR390'),
    ('SMH039-01', 'DLMS认证', 'SMPR391'),
    ('SMH039-02', 'IDIS认证', 'SMPR392'),
    ('SMH040-01', 'IEC 62052-31 2015\n适用范围：安全要求', 'SMPR396'),
    ('SMH040-02', 'IEC 62055-31', 'SMPR397'),
    ('SMH040-03', '继电器认证机构(默认整机)', 'SMPR398'),
    ('SMH041-01', '可靠性预计 (IEC 62059-41)', 'SMPR399'),
    ('SMH041-02', '可靠性预计认证机构', 'SMPR400'),
    ('SMH041-03', 'ART/ALT (IEC 62059-31)', 'SMPR401'),
    ('SMH041-04', 'ART/ALT认证机构', 'SMPR402'),
    ('SMH041-05', '计量耐久性', 'SMPR403'),
    ('SMH042-01', 'STS', 'SMPR404'),
    ('SMH042-02', 'IEC 62055-31', 'SMPR405'),
    ('SMH044-16', '所在本国认证(请注明)', 'SMPR406'),
    ('SMS001-01', '整机最大重量(kg)', 'SMPR029'),
    ('SMS001-02', '外壳尺寸 - 最大长度(mm) \nMaximum size of meter  (height)', 'SMPR286'),
    ('SMS001-03', '外壳尺寸 - 最大宽度(mm)\nMaximum size of meter  (width)', 'SMPR287'),
    ('SMS001-04', '外壳尺寸 - 最大厚度(mm)\nMaximum size of meter (depth)', 'SMPR288'),
    ('SMS001-05', '安装尺寸 - 宽(mm)\nMounting dimensions', 'SMPR289'),
    ('SMS001-06', '安装尺寸 - 高(mm)\nMounting dimensions', 'SMPR290'),
    ('SMS002-01', '外壳特殊要求 - 堆叠数量 stackable', 'SMPR291'),
    ('SMS002-02', '面壳与底壳固定方式', 'SMPR292'),
    ('SMS002-03', '外壳材料 Meter housing material', 'SMPR293'),
    ('SMS002-04', '外壳颜色Meter housing color', 'SMPR294'),
    ('SMS002-05', '外壳是否透明Transparent', 'SMPR295'),
    ('SMS003-01', '型式 hook', 'SMPR308'),
    ('SMS003-02', '是否需要伸出底壳本体(The top holes shall be located such that the holding screw is not accessible to the customer after installing the meters.', 'SMPR309'),
    ('SMS003-03', '是否支持辅助提绳/提手(The top fixing hole bracket shall be made adjustable with a handle strap affixed to the bracket', 'SMPR310'),
    ('SMS004-01', 'IP等级 Degree of protection', 'SMPR013'),
    ('SMS004-02', '安装环境', 'SMPR012'),
    ('SMS005-01', '铭牌类型Nameplate', 'SMPR296'),
    ('SMS005-02', '铭牌颜色', 'SMPR297'),
    ('SMS006-01', '铅封形式sealing', 'SMPR347'),
    ('SMS006-02', '铅封线形式sealing', 'SMPR348'),
    ('SMS006-03', '铅封上的标识要求marking on sealing', 'SMPR349'),
    ('SMS006-04', '螺钉尺寸 screw on cover', 'SMPR350'),
    ('SMS006-05', '铅封孔径 (mm) hole for sealing wires', 'SMPR351'),
    ('SMS006-06', '铅封孔径类型 type', 'SMPR352'),
    ('SMS007-01', '非铅封按键数量 Non sealing button', 'SMPR298'),
    ('SMS007-02', '铅封按键数量 Sealing button', 'SMPR299'),
    ('SMS007-03', '触摸按键数量 Touch button', 'SMPR300'),
    ('SMS007-04', '光按键数量', 'SMPR301'),
    ('SMS007-05', '铅封按键需要独立的端子盖防护sealed separately', 'SMPR302'),
    ('SMS008-01', '尾盖类型 terminal cover', 'SMPR303'),
    ('SMS008-02', '尾盖长度- 端子底部至尾盖底部的空间要求(mm)\nMinimum free space between bottom of terminal and terminal cover(mm)', 'SMPR304'),
    ('SMS008-03', '尾盖是否透明 Transparent', 'SMPR305'),
    ('SMS008-04', '尾盖过线槽要求 - 正面bottom entry connection type', 'SMPR306'),
    ('SMS008-05', '尾盖过线槽要求 - 侧面Side entry connection type', 'SMPR307'),
    ('SMS009-01', '端子座-制式 Type', 'SMPR311'),
    ('SMS009-02', '端子材料terminal material', 'SMPR312'),
    ('SMS009-03', '端子颜色 terminal block color', 'SMPR313'),
    ('SMS009-04', '端子座-是否需要保护盖板 terminal lid', 'SMPR314'),
    ('SMS009-05', '端子座-脱扣\n(电压端子和电流端子 是/否 需要做可分离设计(即脱扣))', 'SMPR315'),
    ('SMS009-06', '端子座-脱扣(脱扣装置位于表壳 内/外 部)', 'SMPR316'),
    ('SMS010-01', '端子类型Type', 'SMPR317'),
    ('SMS010-02', '端子螺钉数量 screw qty', 'SMPR318'),
    ('SMS010-03', '螺钉规格 screw', 'SMPR319'),
    ('SMS010-04', '螺钉头槽型screw head type', 'SMPR320'),
    ('SMS010-05', '螺钉材质 screw material', 'SMPR321'),
    ('SMS010-06', '螺钉镀层 costing/plated', 'SMPR322'),
    ('SMS010-10', '接线孔直径(mm)', 'SMPR323'),
    ('SMS010-08', '端子孔深(mm, 从塑胶孔起计算)', 'SMPR324'),
    ('SMS010-09', '导线材质的要求', 'SMPR325'),
    ('SMS010-10', '导线尺寸的要求(mm^2)', 'SMPR326'),
    ('SMS010-11', '导线类型的要求', 'SMPR327'),
    ('SMS010-12', '接线扭力要求(N.M)', 'SMPR328'),
    ('SMS010-13', '是否要线鼻子sleeve', 'SMPR329'),
    ('SMS011-01', '端子类型', 'SMPR330'),
    ('SMS011-02', '端子材质', 'SMPR331'),
    ('SMS011-03', '端子镀层costing/plated', 'SMPR332'),
    ('SMS011-04', '接线孔直径 (mm)', 'SMPR333'),
    ('SMS011-05', '端子孔深(mm, 从塑胶孔起计算)', 'SMPR334'),
    ('SMS011-06', '是否需要端子盖板', 'SMPR335'),
    ('SMS011-07', '单端子螺钉数量', 'SMPR336'),
    ('SMS011-08', '螺钉规格', 'SMPR337'),
    ('SMS011-09', '螺钉头槽型', 'SMPR338'),
    ('SMS011-11', '螺钉材质 screw material', 'SMPR339'),
    ('SMS011-11', '螺钉镀层', 'SMPR340'),
    ('SMS011-12', '导线材质的要求connection of copper or aluminium wires with a minimum cross-section of 25 mm2', 'SMPR341'),
    ('SMS011-13', '导线材质绝缘层的要求', 'SMPR342'),
    ('SMS011-14', '导线尺寸的要求(mm^2)cross-section of 25 mm2', 'SMPR343'),
    ('SMS011-15', '导线类型的要求', 'SMPR344'),
    ('SMS011-16', '接线扭力要求torque force', 'SMPR345'),
    ('SMS011-17', '是否要线鼻子sleeve', 'SMPR346'),
    ('SMS012-01', '防护绝缘等级', 'SMPR353'),
)


# ---------------------------------------------------------------------------
# Django 初始化与基础工具
# ---------------------------------------------------------------------------


def bootstrap():
    here = os.path.dirname(os.path.abspath(__file__))
    for base in (os.getcwd(), here, os.path.dirname(here)):
        if os.path.isfile(os.path.join(base, "manage.py")) and os.path.isdir(
            os.path.join(base, "plane")
        ):
            break
    else:
        sys.exit("找不到 manage.py：请在 apps/api 目录（容器里是 /code）下执行本脚本。")
    os.chdir(base)
    sys.path.insert(0, base)
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "plane.settings.production")

    import django

    django.setup()


def describe_database():
    from django.db import connection

    conf = connection.settings_dict
    return f"{conf.get('HOST') or 'localhost'}:{conf.get('PORT') or 5432}/{conf.get('NAME')}"


def clean_param_no(value):
    """去除首尾空白与前导反引号（兼容正式库 `SMH039-02）。"""
    return str(value or "").strip().lstrip("`").strip().upper()


def norm_name(value):
    """参数名归一化：去掉所有空白并小写，用于区分重复参数编号（如 SMS010-10 / SMS011-11）。"""
    return "".join(str(value or "").split()).lower()


def clean_text(value):
    if value is None:
        return ""
    if isinstance(value, (int, float)):
        return str(value).strip()
    return str(value).strip()


def build_mapping_index():
    """构建三级匹配索引：
    1. (param_no, norm_param_name) -> smpr（精准区分重复参数编号）
    2. 唯一 param_no -> smpr（兼容参数名被微调的情况）
    3. 唯一 norm_param_name -> smpr（兼容早期导入产品的旧参数编号，如 SMH010-06~11 / SMH031-04~05 / 脏字符 `）
    """
    exact = {}
    by_no = defaultdict(list)
    by_name = defaultdict(list)
    for param_no, param_name, smpr_code in PARAM_SMPR_MAPPINGS:
        pno = clean_param_no(param_no)
        nname = norm_name(param_name)
        smpr = clean_param_no(smpr_code)
        exact[(pno, nname)] = smpr
        by_no[pno].append(smpr)
        if nname:
            by_name[nname].append(smpr)
    unique_by_no = {pno: smprs[0] for pno, smprs in by_no.items() if len(smprs) == 1}
    unique_by_name = {n: smprs[0] for n, smprs in by_name.items() if len(smprs) == 1}
    return exact, unique_by_no, unique_by_name


def resolve_smpr_code(param_no, param_name, exact_index, unique_no_index, unique_name_index):
    pno = clean_param_no(param_no)
    nname = norm_name(param_name)
    if pno:
        hit = exact_index.get((pno, nname))
        if hit:
            return hit
        hit = unique_no_index.get(pno)
        if hit:
            return hit
    if nname:
        return unique_name_index.get(nname)
    return None


def parse_kf_codes(raw):
    if not raw:
        return []
    seen = []
    for token in KF_SPLIT_RE.split(str(raw).strip()):
        code = token.strip().upper()
        if code and code not in seen:
            seen.append(code)
    return seen


def main_record_sort_key(row):
    status = clean_text(row.get(MAIN_FIELD_STATUS))
    prio = MAIN_STATUS_PRIORITY.get(status, 1)
    ts = clean_text(row.get("updateTime") or row.get("createTime"))
    return (prio, ts, clean_text(row.get("_id")))


# ---------------------------------------------------------------------------
# 图片尺寸探测（纯标准库，无 Pillow 依赖）与 HTML 构造
# ---------------------------------------------------------------------------


def probe_image_size(data):
    """从图片二进制头解析 (width, height)，识别失败返回 (None, None)。"""
    if not data or len(data) < 24:
        return None, None

    # PNG
    if data[:8] == b"\x89PNG\r\n\x1a\n" and data[12:16] == b"IHDR":
        w, h = struct.unpack(">II", data[16:24])
        if w > 0 and h > 0:
            return w, h

    # GIF
    if data[:6] in (b"GIF87a", b"GIF89a"):
        w, h = struct.unpack("<HH", data[6:10])
        if w > 0 and h > 0:
            return w, h

    # JPEG
    if data[:2] == b"\xff\xd8":
        i = 2
        n = len(data)
        while i + 4 <= n:
            if data[i] != 0xFF:
                break
            while i < n and data[i] == 0xFF:
                i += 1
            if i >= n:
                break
            marker = data[i]
            i += 1
            if marker in (0xD8, 0xD9, 0x01) or 0xD0 <= marker <= 0xD7:
                continue
            if i + 2 > n:
                break
            seg_len = struct.unpack(">H", data[i : i + 2])[0]
            if seg_len < 2 or i + seg_len > n:
                break
            if marker in (
                0xC0, 0xC1, 0xC2, 0xC3,
                0xC5, 0xC6, 0xC7,
                0xC9, 0xCA, 0xCB,
                0xCD, 0xCE, 0xCF,
            ):
                if seg_len >= 7:
                    h, w = struct.unpack(">HH", data[i + 3 : i + 7])
                    if w > 0 and h > 0:
                        return w, h
                break
            i += seg_len

    # WebP
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP" and len(data) >= 30:
        chunk = data[12:16]
        if chunk == b"VP8 " and data[23:26] == b"\x9d\x01\x2a":
            w = struct.unpack("<H", data[26:28])[0] & 0x3FFF
            h = struct.unpack("<H", data[28:30])[0] & 0x3FFF
            if w > 0 and h > 0:
                return w, h
        elif chunk == b"VP8L" and data[20] == 0x2F:
            bits = struct.unpack("<I", data[21:25])[0]
            w = (bits & 0x3FFF) + 1
            h = ((bits >> 14) & 0x3FFF) + 1
            if w > 0 and h > 0:
                return w, h
        elif chunk == b"VP8X" and len(data) >= 30:
            w = 1 + int.from_bytes(data[24:27], "little")
            h = 1 + int.from_bytes(data[27:30], "little")
            if w > 0 and h > 0:
                return w, h

    return None, None


def extract_jdy_image_key(img_item):
    url = clean_text(img_item.get("url"))
    if url:
        qs = parse_qs(urlparse(url).query)
        key = (qs.get("key") or [""])[0].strip()
        if key:
            return key
    sig = f"{url}|{img_item.get('name', '')}|{img_item.get('size', '')}"
    return hashlib.sha1(sig.encode("utf-8")).hexdigest()[:32]


def download_image(url, retries=2):
    last_exc = None
    for attempt in range(retries + 1):
        try:
            resp = requests.get(url, timeout=(5, 30))
            if resp.status_code == 200 and resp.content:
                ct = resp.headers.get("Content-Type", "").split(";")[0].strip()
                return resp.content, ct
            last_exc = RuntimeError(f"HTTP {resp.status_code}, bytes={len(resp.content)}")
        except Exception as exc:
            last_exc = exc
        if attempt < retries:
            time.sleep(0.5 * (attempt + 1))
    raise RuntimeError(f"下载简道云图片失败: {last_exc}")


def build_image_component_html(asset_id, width=None, height=None):
    node_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"jdy-meter-img:{asset_id}"))
    attrs = [
        f'id="{node_id}"',
        f'src="{asset_id}"',
    ]
    if width and height and width > 0 and height > 0:
        ratio = width / height
        disp_w = min(int(width), MAX_IMAGE_DISPLAY_WIDTH)
        disp_h = max(1, round(disp_w / ratio))
        attrs.append(f'width="{disp_w}px"')
        attrs.append(f'height="{disp_h}px"')
        attrs.append(f'aspectratio="{ratio:.6f}"')
    attrs.append('alignment="left"')
    attrs.append('status="uploaded"')
    return f"<image-component {' '.join(attrs)}></image-component>"


def sanitize_html(html_str):
    from plane.utils.content_validator import validate_html_content

    if not html_str:
        return ""
    is_valid, err_msg, cleaned = validate_html_content(html_str)
    if not is_valid:
        raise ValueError(f"HTML 清洗校验失败: {err_msg}")
    return cleaned if cleaned is not None else html_str


def plain_text_to_rich_html(raw_text):
    from plane.utils.requirement_excel import text_to_html

    text = clean_text(raw_text)
    if not text:
        return ""
    return sanitize_html(text_to_html(text))


def format_rule_value(raw_text, rule):
    """按本系统 rule_value 字段的取值规则格式化形状，但跳过内容校验阻断。"""
    from plane.utils.requirement_rule import (
        check_rule_value,
        parse_rule,
        rule_has_options,
        rule_is_usable,
    )

    text = clean_text(raw_text)
    if not text:
        return None

    rule = rule if isinstance(rule, dict) else {}
    parsed = parse_rule(rule.get("expr") or "")

    # 规则是图片时不塞入纯文本，避免破坏资产数组结构
    if parsed.get("image"):
        return None

    if parsed.get("rich"):
        return plain_text_to_rich_html(text)

    if not rule_is_usable(parsed) or parsed.get("text"):
        return text

    multiple = bool(rule.get("multiple")) and rule_has_options(parsed)
    allow_custom = bool(rule.get("allow_custom"))

    if multiple:
        # 仅当按顿号拆分后每一项都属于选项集合时才拆成多项，避免破坏带顿号的说明文字
        candidate = [text]
        if "、" in text:
            parts = [p.strip() for p in text.split("、") if p.strip()]
            if len(parts) > 1:
                probe = check_rule_value(parsed, True, False, parts)
                if probe["ok"]:
                    return probe["value"]
        result = check_rule_value(parsed, True, allow_custom, candidate)
        return result["value"] if result["ok"] else [text]

    result = check_rule_value(parsed, False, allow_custom, text)
    return result["value"] if result["ok"] else text


# ---------------------------------------------------------------------------
# 简道云拉取
# ---------------------------------------------------------------------------


def fetch_jdy_main_index():
    """拉取简道云电表产品需求主表，返回 kf_code -> [main_row, ...]。"""
    from plane.integrations.jiandaoyun import fetch_entry_rows

    rows, pages = fetch_entry_rows(
        JDY_APP_ID,
        JDY_MAIN_ENTRY_ID,
        [
            MAIN_FIELD_PR_NO,
            MAIN_FIELD_KF_CODES,
            MAIN_FIELD_STATUS,
            "createTime",
            "updateTime",
        ],
    )
    kf_index = defaultdict(list)
    for row in rows:
        for kf in parse_kf_codes(row.get(MAIN_FIELD_KF_CODES)):
            kf_index[kf].append(row)
    return rows, pages, kf_index


def fetch_jdy_details_by_parent(parent_id):
    """按主表 _id 拉取简道云明细表全部记录，返回 smpr_code -> detail_row。"""
    from plane.integrations.jiandaoyun import fetch_entry_rows

    rows, _ = fetch_entry_rows(
        JDY_APP_ID,
        JDY_DETAIL_ENTRY_ID,
        [
            DETAIL_FIELD_PARENT_ID,
            DETAIL_FIELD_PR_NO,
            DETAIL_FIELD_SMPR_CODE,
            DETAIL_FIELD_BU_DESC,
            DETAIL_FIELD_BU_DESC_LEGACY,
            DETAIL_FIELD_RD_DESC,
            DETAIL_FIELD_CUST_DESC,
            DETAIL_FIELD_REMARK_TEXT,
            DETAIL_FIELD_REMARK_IMAGES,
            "createTime",
            "updateTime",
        ],
        filter={
            "rel": "and",
            "cond": [
                {
                    "field": DETAIL_FIELD_PARENT_ID,
                    "type": "text",
                    "method": "eq",
                    "value": [parent_id],
                }
            ],
        },
    )
    by_smpr = {}
    for row in rows:
        smpr = clean_param_no(row.get(DETAIL_FIELD_SMPR_CODE))
        if not smpr:
            continue
        prev = by_smpr.get(smpr)
        if prev is None or clean_text(row.get("updateTime")) >= clean_text(
            prev.get("updateTime")
        ):
            by_smpr[smpr] = row
    return rows, by_smpr


# ---------------------------------------------------------------------------
# 核心同步逻辑
# ---------------------------------------------------------------------------


def resolve_field_ids(workspace):
    from plane.db.models import RequirementField, RequirementType

    req_type = RequirementType.objects.filter(
        workspace=workspace,
        name=TARGET_REQUIREMENT_TYPE_NAME,
        deleted_at__isnull=True,
    ).first()
    if req_type is None:
        sys.exit(f"工作区 {workspace.slug} 中找不到需求类型「{TARGET_REQUIREMENT_TYPE_NAME}」。")

    form_field = RequirementField.objects.filter(
        requirement_type=req_type,
        parent_field__isnull=True,
        name=FORM_FIELD_NAME,
        deleted_at__isnull=True,
    ).first()
    if form_field is None:
        sys.exit(f"需求类型「{req_type.name}」中找不到表单字段「{FORM_FIELD_NAME}」。")

    sub_by_name = {
        f.name: str(f.id)
        for f in RequirementField.objects.filter(
            requirement_type=req_type,
            parent_field=form_field,
            deleted_at__isnull=True,
        )
    }
    required_names = [
        SUBFIELD_PARAM_NO,
        SUBFIELD_PARAM_NAME,
        SUBFIELD_RULE,
        SUBFIELD_BU_DESC,
        SUBFIELD_RD_DESC,
        SUBFIELD_CUST_DESC,
        SUBFIELD_REMARK,
    ]
    missing = [name for name in required_names if name not in sub_by_name]
    if missing:
        sys.exit(f"表单「{FORM_FIELD_NAME}」缺少子字段：{missing}")

    return req_type, str(form_field.id), {
        "param_no": sub_by_name[SUBFIELD_PARAM_NO],
        "param_name": sub_by_name[SUBFIELD_PARAM_NAME],
        "rule": sub_by_name[SUBFIELD_RULE],
        "bu": sub_by_name[SUBFIELD_BU_DESC],
        "rd": sub_by_name[SUBFIELD_RD_DESC],
        "cust": sub_by_name[SUBFIELD_CUST_DESC],
        "remark": sub_by_name[SUBFIELD_REMARK],
    }


class ImageAssetManager:
    """按产品幂等转存简道云图片为本系统 REQUIREMENT_ATTACHMENT FileAsset。"""

    def __init__(self, *, workspace, product, operator, commit, check_images, network_zone):
        self.workspace = workspace
        self.product = product
        self.operator = operator
        self.commit = commit
        self.check_images = check_images
        self.network_zone = network_zone
        self.storage = None
        self.uploaded_keys = []
        self.stats = {
            "reused": 0,
            "uploaded": 0,
            "planned_upload": 0,
            "checked_ok": 0,
            "failed": 0,
        }
        self.errors = []
        self._cache = {}
        self._load_existing()

    def _load_existing(self):
        from plane.db.models import FileAsset

        existing = FileAsset.objects.filter(
            workspace=self.workspace,
            entity_type=FileAsset.EntityTypeContext.REQUIREMENT_ATTACHMENT,
            entity_identifier=str(self.product.id),
            external_source=EXTERNAL_SOURCE,
            is_uploaded=True,
            is_deleted=False,
        )
        for asset in existing:
            if asset.external_id:
                dims = (asset.storage_metadata or {}).get("image_dimensions") or {}
                self._cache[asset.external_id] = (
                    str(asset.id),
                    dims.get("width"),
                    dims.get("height"),
                )

    def _get_storage(self):
        if self.storage is None:
            from plane.settings.storage import S3Storage

            self.storage = S3Storage()
        return self.storage

    def ensure_image(self, img_item, *, context_label):
        from plane.db.models import FileAsset

        if not isinstance(img_item, dict):
            return None
        url = clean_text(img_item.get("url"))
        if not url:
            return None

        jdy_key = extract_jdy_image_key(img_item)
        ext_id = f"{self.product.id}:{jdy_key}"
        if ext_id in self._cache:
            self.stats["reused"] += 1
            asset_id, w, h = self._cache[ext_id]
            return build_image_component_html(asset_id, w, h)

        orig_name = clean_text(img_item.get("name")) or f"{jdy_key}.png"
        mime_hint = clean_text(img_item.get("mime")) or "image/png"

        if not self.commit:
            w, h = None, None
            if self.check_images:
                try:
                    content, ct = download_image(url)
                    w, h = probe_image_size(content)
                    self.stats["checked_ok"] += 1
                except Exception as exc:
                    self.stats["failed"] += 1
                    self.errors.append(f"{context_label} ({orig_name}): {exc}")
                    return None
            self.stats["planned_upload"] += 1
            fake_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"dryrun:{ext_id}"))
            self._cache[ext_id] = (fake_id, w, h)
            return build_image_component_html(fake_id, w, h)

        # commit 模式：真实下载 → 创建 FileAsset → 上传 MinIO
        try:
            content, ct = download_image(url)
        except Exception as exc:
            self.stats["failed"] += 1
            self.errors.append(f"{context_label} ({orig_name}): {exc}")
            return None

        mime = ct if ct.startswith("image/") else mime_hint
        w, h = probe_image_size(content)
        storage_meta = {
            "jdy_image_key": jdy_key,
            "jdy_original_name": orig_name,
        }
        if w and h:
            storage_meta["image_dimensions"] = {"width": w, "height": h}

        asset = FileAsset(
            workspace=self.workspace,
            entity_type=FileAsset.EntityTypeContext.REQUIREMENT_ATTACHMENT,
            entity_identifier=str(self.product.id),
            attributes={"name": orig_name, "type": mime, "size": len(content)},
            size=len(content),
            is_uploaded=True,
            network_zone=self.network_zone,
            external_source=EXTERNAL_SOURCE,
            external_id=ext_id,
            storage_metadata=storage_meta,
            created_by=self.operator,
            updated_by=self.operator,
        )
        asset.save()
        key = asset.storage_key
        if not key:
            raise RuntimeError(f"FileAsset {asset.id} 未能生成 storage_key")

        storage = self._get_storage()
        storage.s3_client.put_object(
            Bucket=storage.aws_storage_bucket_name,
            Key=key,
            Body=content,
            ContentType=mime,
        )
        self.uploaded_keys.append(key)
        self.stats["uploaded"] += 1
        self._cache[ext_id] = (str(asset.id), w, h)
        return build_image_component_html(str(asset.id), w, h)

    def cleanup_uploaded_on_rollback(self):
        if not self.uploaded_keys:
            return
        storage = self._get_storage()
        for key in self.uploaded_keys:
            try:
                storage.s3_client.delete_object(
                    Bucket=storage.aws_storage_bucket_name, Key=key
                )
            except Exception as exc:
                print(f"  [WARN] 回滚清理对象 {key} 失败: {exc}", file=sys.stderr)


def build_remark_html(detail_row, img_manager, *, context_label):
    """合并备注文字（前）+ 图片（后）为清洗后的富文本 HTML。"""
    parts = []
    text = clean_text(detail_row.get(DETAIL_FIELD_REMARK_TEXT))
    if text:
        parts.append(plain_text_to_rich_html(text))

    images = detail_row.get(DETAIL_FIELD_REMARK_IMAGES) or []
    if isinstance(images, list):
        for img in images:
            tag = img_manager.ensure_image(img, context_label=context_label)
            if tag:
                parts.append(tag)

    if not parts:
        return ""
    return sanitize_html("".join(parts))


def parse_pr_overrides(raw_items):
    overrides = {}
    for item in raw_items or []:
        if "=" not in item:
            sys.exit(f"--pr-override 格式错误（应为 KF号=PR单号）: {item}")
        kf, pr = item.split("=", 1)
        overrides[kf.strip().upper()] = pr.strip().upper()
    return overrides


def sync_product(
    *,
    workspace,
    product,
    main_row,
    detail_by_smpr,
    req_type,
    form_field_id,
    fids,
    exact_index,
    unique_no_index,
    unique_name_index,
    operator,
    commit,
    overwrite_empty,
    check_images,
    network_zone,
    report_rows,
):
    from django.db import transaction
    from django.utils import timezone
    from plane.db.models import Requirement

    pr_no = clean_text(main_row.get(MAIN_FIELD_PR_NO))
    reqs = list(
        Requirement.objects.filter(
            product=product,
            requirement_type=req_type,
            deleted_at__isnull=True,
        ).order_by("sequence_id")
    )

    summary = {
        "kf": product.identifier,
        "product_name": product.name,
        "pr_no": pr_no,
        "main_status": clean_text(main_row.get(MAIN_FIELD_STATUS)),
        "total_reqs": len(reqs),
        "skipped_locked_reqs": 0,
        "updated_reqs": 0,
        "param_rows_total": 0,
        "param_rows_matched": 0,
        "param_rows_unmapped": 0,
        "param_rows_no_jdy_smpr": 0,
        "param_rows_changed": 0,
        "col_updates": {"bu": 0, "rd": 0, "cust": 0, "remark": 0},
        "col_kept_non_empty": {"bu": 0, "rd": 0, "cust": 0, "remark": 0},
    }

    if not reqs:
        return summary, None

    img_manager = ImageAssetManager(
        workspace=workspace,
        product=product,
        operator=operator,
        commit=commit,
        check_images=check_images,
        network_zone=network_zone,
    )

    def _run():
        now = timezone.now()
        for req in reqs:
            display_id = f"{product.identifier}-{req.sequence_id}"
            if req.pending_change_item_id is not None:
                summary["skipped_locked_reqs"] += 1
                report_rows.append(
                    [product.identifier, pr_no, display_id, "", "", "SKIPPED_IN_REVIEW", "", ""]
                )
                continue
            if req.status == "closed":
                summary["skipped_locked_reqs"] += 1
                report_rows.append(
                    [product.identifier, pr_no, display_id, "", "", "SKIPPED_CLOSED", "", ""]
                )
                continue

            data = copy.deepcopy(req.data or {})
            form_rows = data.get(form_field_id)
            if not isinstance(form_rows, list) or not form_rows:
                continue

            req_changed = False
            for row_item in form_rows:
                if not isinstance(row_item, dict):
                    continue
                values = row_item.get("values")
                if not isinstance(values, dict):
                    continue

                summary["param_rows_total"] += 1
                raw_pno = values.get(fids["param_no"])
                raw_pname = values.get(fids["param_name"])
                smpr = resolve_smpr_code(
                    raw_pno, raw_pname, exact_index, unique_no_index, unique_name_index
                )
                if not smpr:
                    summary["param_rows_unmapped"] += 1
                    continue

                detail = detail_by_smpr.get(smpr)
                if detail is None:
                    summary["param_rows_no_jdy_smpr"] += 1
                    continue

                summary["param_rows_matched"] += 1
                rule_val = values.get(fids["rule"])
                ctx_label = f"{product.identifier}/{display_id}/{clean_param_no(raw_pno)}({smpr})"

                # 1) BU需求描述（空时兜底早期字段 _widget_1739961770958）
                bu_raw = clean_text(detail.get(DETAIL_FIELD_BU_DESC))
                if not bu_raw:
                    bu_raw = clean_text(detail.get(DETAIL_FIELD_BU_DESC_LEGACY))
                new_bu = format_rule_value(bu_raw, rule_val) if bu_raw else None

                # 2) 研发需求描述
                rd_raw = clean_text(detail.get(DETAIL_FIELD_RD_DESC))
                new_rd = format_rule_value(rd_raw, rule_val) if rd_raw else None

                # 3) 客户原始需求描述
                cust_raw = clean_text(detail.get(DETAIL_FIELD_CUST_DESC))
                new_cust = plain_text_to_rich_html(cust_raw) if cust_raw else ""

                # 4) 备注/图片 -> 备注（文字在前，图片在后）
                new_remark = build_remark_html(detail, img_manager, context_label=ctx_label)
                img_count = len(detail.get(DETAIL_FIELD_REMARK_IMAGES) or [])

                changed_cols = []
                for col_key, fid, new_val, empty_val in (
                    ("bu", fids["bu"], new_bu, None),
                    ("rd", fids["rd"], new_rd, None),
                    ("cust", fids["cust"], new_cust, ""),
                    ("remark", fids["remark"], new_remark, ""),
                ):
                    old_val = values.get(fid)
                    new_is_empty = new_val in (None, "", [])
                    old_is_empty = old_val in (None, "", [])
                    if new_is_empty:
                        if old_is_empty:
                            continue
                        if not overwrite_empty:
                            summary["col_kept_non_empty"][col_key] += 1
                            continue
                        target_val = empty_val
                    else:
                        target_val = new_val

                    if old_val != target_val:
                        values[fid] = target_val
                        summary["col_updates"][col_key] += 1
                        changed_cols.append(col_key)

                if changed_cols:
                    req_changed = True
                    summary["param_rows_changed"] += 1
                    report_rows.append(
                        [
                            product.identifier,
                            pr_no,
                            display_id,
                            clean_param_no(raw_pno),
                            smpr,
                            "UPDATED" if commit else "WOULD_UPDATE",
                            ",".join(changed_cols),
                            str(img_count),
                        ]
                    )

            if req_changed:
                summary["updated_reqs"] += 1
                if commit:
                    req.data = data
                    req.version = (req.version or 1) + 1
                    req.updated_by = operator
                    req.updated_at = now
                    req.save(update_fields=["data", "version", "updated_by", "updated_at"])

    if commit:
        try:
            with transaction.atomic():
                _run()
        except Exception:
            img_manager.cleanup_uploaded_on_rollback()
            raise
    else:
        _run()

    return summary, img_manager


def main():
    parser = argparse.ArgumentParser(
        description="简道云电表产品需求明细 → PMS 硬件及结构研发需求一次性同步脚本（默认 dry-run 预演）"
    )
    parser.add_argument("--workspace", default="kfcd", help="工作区 slug（默认 kfcd）")
    parser.add_argument(
        "--kf",
        action="append",
        default=[],
        help="只同步指定产品 KF 号，可多次传入或用逗号分隔；不传则扫描全部已导入需求的电表产品",
    )
    parser.add_argument(
        "--pr-override",
        action="append",
        default=[],
        help="手工指定 KF 号使用的 PR 单号（格式 KF11A078=PR2502002），可多次传入",
    )
    parser.add_argument(
        "--operator-email",
        default="admin@kaifa.cn",
        help="记录 updated_by 与图片上传人的账号邮箱（默认 admin@kaifa.cn）",
    )
    parser.add_argument(
        "--network-zone",
        default="wan",
        choices=("wan", "lan"),
        help="转存图片的 network_zone（默认 wan）",
    )
    parser.add_argument(
        "--overwrite-empty",
        action="store_true",
        help="简道云某列为空时也清空 PMS 原有值（默认保留原值）",
    )
    parser.add_argument(
        "--check-images",
        action="store_true",
        help="dry-run 模式下真实请求下载简道云图片验证连通性（不上传对象存储）",
    )
    parser.add_argument(
        "--report",
        default="",
        help="可选：将逐行变更明细输出为 CSV 文件",
    )
    parser.add_argument(
        "--commit",
        action="store_true",
        help="正式写入数据库并上传图片到对象存储（不加此参数时仅预演不落库）",
    )
    args = parser.parse_args()

    bootstrap()

    from django.conf import settings
    from plane.db.models import Product, Requirement, User, Workspace

    mode_label = "COMMIT（正式写入）" if args.commit else "DRY-RUN（只读预演，不落库）"
    jdy_host = urlparse(getattr(settings, "JIANDAOYUN_API_BASE_URL", "")).netloc or "(未配置)"
    print(f"============================================================")
    print(f"模式       : {mode_label}")
    print(f"当前数据库 : {describe_database()}")
    print(f"简道云网关 : {jdy_host}")
    print(f"工作区     : {args.workspace}")
    print(f"空值策略   : {'强制清空' if args.overwrite_empty else '保留 PMS 原值'}")
    print(f"============================================================")

    workspace = Workspace.objects.filter(slug=args.workspace, deleted_at__isnull=True).first()
    if workspace is None:
        sys.exit(f"找不到工作区：{args.workspace}")

    operator = User.objects.filter(email=args.operator_email).first()
    if operator is None:
        sys.exit(f"找不到操作人账号：{args.operator_email}")

    req_type, form_field_id, fids = resolve_field_ids(workspace)
    exact_index, unique_no_index, unique_name_index = build_mapping_index()
    print(
        f"已加载映射表: {len(PARAM_SMPR_MAPPINGS)} 条"
        f"（精确索引 {len(exact_index)}，唯一编号索引 {len(unique_no_index)}，唯一名称兜底 {len(unique_name_index)}）"
    )

    # 1. 拉取简道云主表
    main_rows, pages, kf_index = fetch_jdy_main_index()
    print(f"简道云主表  : {len(main_rows)} 条（{pages} 页），涉及去重 KF 号 {len(kf_index)} 个")

    pr_overrides = parse_pr_overrides(args.pr_override)
    main_by_pr = {clean_text(r.get(MAIN_FIELD_PR_NO)).upper(): r for r in main_rows}

    # 2. 筛选本系统电表产品
    target_kfs = set()
    for item in args.kf:
        target_kfs.update(parse_kf_codes(item))

    qs = Product.objects.select_related("product_template").filter(
        workspace=workspace,
        deleted_at__isnull=True,
        is_set=False,
        product_template__name=TARGET_PRODUCT_TEMPLATE_NAME,
    )
    if target_kfs:
        # 校验用户指定的 KF 是否存在且为电表
        all_specified = {
            p.identifier.strip().upper(): p
            for p in Product.objects.select_related("product_template").filter(
                workspace=workspace,
                deleted_at__isnull=True,
                identifier__in=list(target_kfs),
            )
        }
        for kf in sorted(target_kfs):
            p = all_specified.get(kf)
            if p is None:
                print(f"[SKIP] 指定 KF={kf} 在本系统不存在")
            elif p.is_set or (p.product_template and p.product_template.name != TARGET_PRODUCT_TEMPLATE_NAME):
                tpl = p.product_template.name if p.product_template else "(空)"
                print(f"[SKIP] 指定 KF={kf} 产品大类为「{tpl}」（is_set={p.is_set}），非电表产品")
        qs = qs.filter(identifier__in=list(target_kfs))

    meter_products = list(qs.order_by("identifier"))

    # 预先找出哪些电表产品已有「硬件及结构研发需求」
    product_ids_with_reqs = set(
        Requirement.objects.filter(
            product__in=meter_products,
            requirement_type=req_type,
            deleted_at__isnull=True,
        ).values_list("product_id", flat=True)
    )

    candidates = []
    skipped_empty_products = 0
    skipped_no_jdy = 0
    for product in meter_products:
        kf = product.identifier.strip().upper()
        if kf not in kf_index and kf not in pr_overrides:
            skipped_no_jdy += 1
            continue
        if product.id not in product_ids_with_reqs:
            skipped_empty_products += 1
            continue
        if kf in pr_overrides:
            pr_no = pr_overrides[kf]
            main_row = main_by_pr.get(pr_no)
            if main_row is None:
                sys.exit(f"--pr-override 指定的 PR 单号在简道云主表不存在: {kf}={pr_no}")
        else:
            matched_mains = kf_index[kf]
            matched_mains_sorted = sorted(matched_mains, key=main_record_sort_key, reverse=True)
            main_row = matched_mains_sorted[0]
            if len(matched_mains_sorted) > 1:
                others = [
                    f"{clean_text(r.get(MAIN_FIELD_PR_NO))}({clean_text(r.get(MAIN_FIELD_STATUS))}, {clean_text(r.get('updateTime'))[:10]})"
                    for r in matched_mains_sorted
                ]
                print(f"[INFO] {kf} 命中多张 PR 单，已按优先级选定首张: {others}")
        candidates.append((product, main_row))

    print(
        f"产品筛选结果: 电表总数={len(meter_products)}，"
        f"无简道云主表记录={skipped_no_jdy}，"
        f"空产品跳过（未导入需求）={skipped_empty_products}，"
        f"待同步产品={len(candidates)}"
    )

    if not candidates:
        print("没有需要同步的产品，结束。")
        return

    detail_cache = {}
    report_rows = []
    total_errors = []

    for product, main_row in candidates:
        parent_id = clean_text(main_row.get("_id"))
        pr_no = clean_text(main_row.get(MAIN_FIELD_PR_NO))
        if parent_id not in detail_cache:
            raw_details, detail_by_smpr = fetch_jdy_details_by_parent(parent_id)
            detail_cache[parent_id] = (len(raw_details), detail_by_smpr)
        detail_count, detail_by_smpr = detail_cache[parent_id]

        print(f"\n>>> 处理产品 {product.identifier} ({product.name}) <- {pr_no} [主表={parent_id}, 状态={main_row.get(MAIN_FIELD_STATUS)}, 明细={detail_count}条]")

        summary, img_mgr = sync_product(
            workspace=workspace,
            product=product,
            main_row=main_row,
            detail_by_smpr=detail_by_smpr,
            req_type=req_type,
            form_field_id=form_field_id,
            fids=fids,
            exact_index=exact_index,
            unique_no_index=unique_no_index,
            unique_name_index=unique_name_index,
            operator=operator,
            commit=args.commit,
            overwrite_empty=args.overwrite_empty,
            check_images=args.check_images,
            network_zone=args.network_zone,
            report_rows=report_rows,
        )

        print(
            f"    需求条数: 共 {summary['total_reqs']} 条 | "
            f"{'已更新' if args.commit else '预计更新'} {summary['updated_reqs']} 条 | "
            f"锁定/关闭跳过 {summary['skipped_locked_reqs']} 条"
        )
        print(
            f"    子表单行: 共 {summary['param_rows_total']} 行 | "
            f"匹配简道云 {summary['param_rows_matched']} 行 | "
            f"映射外 {summary['param_rows_unmapped']} 行 | "
            f"简道云缺SMPR {summary['param_rows_no_jdy_smpr']} 行 | "
            f"{'实际变更' if args.commit else '预计变更'} {summary['param_rows_changed']} 行"
        )
        cu = summary["col_updates"]
        ck = summary["col_kept_non_empty"]
        print(
            f"    四列更新: BU={cu['bu']}, 研发={cu['rd']}, 客户原始={cu['cust']}, 备注={cu['remark']} "
            f"（简道云为空保留原值: BU={ck['bu']}, 研发={ck['rd']}, 客户原始={ck['cust']}, 备注={ck['remark']}）"
        )
        if img_mgr:
            st = img_mgr.stats
            print(
                f"    图片处理: 复用已有={st['reused']}, "
                f"{'新上传=' + str(st['uploaded']) if args.commit else '预计新上传=' + str(st['planned_upload'])}"
                + (f", 预检下载成功={st['checked_ok']}" if (not args.commit and args.check_images) else "")
                + f", 失败={st['failed']}"
            )
            if img_mgr.errors:
                total_errors.extend(img_mgr.errors)
                for err in img_mgr.errors[:10]:
                    print(f"    [ERR] {err}")

    if args.report:
        with open(args.report, "w", newline="", encoding="utf-8-sig") as f:
            writer = csv.writer(f)
            writer.writerow(
                ["产品KF号", "简道云PR单号", "需求编号", "参数编号", "简道云SMPR编号", "动作", "变更列", "图片数"]
            )
            writer.writerows(report_rows)
        print(f"\n已导出明细报告: {args.report}（{len(report_rows)} 行）")

    print("\n============================================================")
    if total_errors:
        print(f"完成，但存在 {len(total_errors)} 条图片下载错误，请核查上述 [ERR] 日志。")
    else:
        print(f"完成，无错误。({'已正式提交落库' if args.commit else 'DRY-RUN 预演结束，未做任何写入'})")
    print("============================================================")


if __name__ == "__main__":
    main()
