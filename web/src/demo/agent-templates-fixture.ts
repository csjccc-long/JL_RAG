// Auto-synced from repo agent/templates/*.json for VITE_DEMO=1 local preview only.
// Tree-shaken completely out of production builds.
export const DEMO_AGENT_TEMPLATES = [
  {
    "id": "23",
    "avatar": "",
    "canvas_type": "Ingestion Pipeline",
    "canvas_types": [
      "Ingestion Pipeline"
    ],
    "canvas_category": "dataflow_canvas",
    "title": {
      "en": "Advanced Ingestion Pipeline",
      "de": "Erweiterte Ingestion Pipeline",
      "zh": "编排复杂的 Ingestion Pipeline"
    },
    "description": {
      "en": "This template demonstrates how to use an LLM to generate summaries, keywords, Q&A, and metadata for each chunk to support diverse retrieval needs.",
      "de": "Diese Vorlage demonstriert, wie ein LLM verwendet wird, um Zusammenfassungen, Schlüsselwörter, Fragen & Antworten und Metadaten für jedes Segment zu generieren, um vielfältige Abrufanforderungen zu unterstützen.",
      "zh": "此模板演示如何利用大模型为切片生成摘要、关键词、问答及元数据，以满足多样化的召回需求。"
    },
    "dsl": {
      "components": {
        "Extractor:CurlyEmusJam": {
          "obj": {
            "component_name": "Extractor"
          }
        },
        "Extractor:LazyCarpetsKiss": {
          "obj": {
            "component_name": "Extractor"
          }
        },
        "Extractor:LovelyPearsRest": {
          "obj": {
            "component_name": "Extractor"
          }
        },
        "Extractor:SmartWindowsHammer": {
          "obj": {
            "component_name": "Extractor"
          }
        },
        "File": {
          "obj": {
            "component_name": "File"
          }
        },
        "Parser:HipSignsRhyme": {
          "obj": {
            "component_name": "Parser"
          }
        },
        "TokenChunker:BumpyStarsPress": {
          "obj": {
            "component_name": "TokenChunker"
          }
        },
        "Tokenizer:WittySunsListen": {
          "obj": {
            "component_name": "Tokenizer"
          }
        }
      },
      "history": [],
      "globals": {},
      "variables": {},
      "retrieval": []
    },
    "create_date": "",
    "create_time": 0,
    "update_date": "",
    "update_time": 0
  },
  {
    "id": "41",
    "avatar": "",
    "canvas_type": "Agent",
    "canvas_types": [
      "Agent",
      "Recommended"
    ],
    "canvas_category": "agent_canvas",
    "title": {
      "en": "CAJAL scientific paper agent",
      "de": "CAJAL-Agent für wissenschaftliche Arbeiten",
      "zh": "CAJAL 科学论文助手"
    },
    "description": {
      "en": "A local-first scientific paper generation agent for RAGFlow. It is preconfigured for Agnuxo/CAJAL-4B-P2PCLAW through Ollama, retrieves knowledge-base evidence, and drafts citation-grounded LaTeX-ready academic sections.",
      "de": "Ein lokal ausgerichteter Agent zur Erstellung wissenschaftlicher Arbeiten in RAGFlow. Er ist für Agnuxo/CAJAL-4B-P2PCLAW über Ollama vorkonfiguriert, ruft Evidenz aus der Wissensdatenbank ab und erstellt zitationsgestützte, LaTeX-fähige akademische Abschnitte.",
      "zh": "面向 RAGFlow 的本地优先科学论文生成助手。该模板预配置 Agnuxo/CAJAL-4B-P2PCLAW（Ollama），可检索知识库证据，并生成带引用依据、适合 LaTeX 的学术章节。"
    },
    "dsl": {
      "components": {
        "Agent:NewPumasLick": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "Message:OrangeYearsShine": {
          "obj": {
            "component_name": "Message"
          }
        },
        "begin": {
          "obj": {
            "component_name": "Begin"
          }
        }
      },
      "history": [],
      "globals": {},
      "variables": {},
      "retrieval": []
    },
    "create_date": "",
    "create_time": 0,
    "update_date": "",
    "update_time": 0
  },
  {
    "id": "24",
    "avatar": "",
    "canvas_type": "Ingestion Pipeline",
    "canvas_types": [
      "Ingestion Pipeline"
    ],
    "canvas_category": "dataflow_canvas",
    "title": {
      "en": "Chunk Summary",
      "de": "Segmentzusammenfassung",
      "zh": "总结切片"
    },
    "description": {
      "en": "This template uses an LLM to generate chunk summaries for building text and vector indexes. During retrieval, summaries enhance matching, and the original chunks are returned as results.",
      "de": "Diese Vorlage nutzt ein LLM zur Generierung von Segmentzusammenfassungen für den Aufbau von Text- und Vektorindizes. Bei der Abfrage verbessern die Zusammenfassungen die Übereinstimmung, während die ursprünglichen Segmente als Ergebnisse zurückgegeben werden.",
      "zh": "此模板利用大模型生成切片摘要，并据此建立全文索引与向量。检索时以摘要提升匹配效果，最终召回对应的原文切片。"
    },
    "dsl": {
      "components": {
        "Extractor:SharpTaxisSay": {
          "obj": {
            "component_name": "Extractor"
          }
        },
        "File": {
          "obj": {
            "component_name": "File"
          }
        },
        "Parser:HipSignsRhyme": {
          "obj": {
            "component_name": "Parser"
          }
        },
        "TokenChunker:ModernPetsKneel": {
          "obj": {
            "component_name": "TokenChunker"
          }
        },
        "Tokenizer:ShaggyShrimpsLose": {
          "obj": {
            "component_name": "Tokenizer"
          }
        }
      },
      "history": [],
      "globals": {},
      "variables": {},
      "retrieval": []
    },
    "create_date": "",
    "create_time": 0,
    "update_date": "",
    "update_time": 0
  },
  {
    "id": "11",
    "avatar": "",
    "canvas_type": "Customer Support",
    "canvas_types": [
      "Customer Support"
    ],
    "canvas_category": "agent_canvas",
    "title": {
      "en": "Customer feedback disptacher",
      "de": "Feedback-Lotse",
      "zh": "客户反馈协调员"
    },
    "description": {
      "en": "Automatically classify customer reviews using LLM (Large Language Model) and route them via email to the relevant departments.",
      "de": "Klassifiziert automatisch Kundenbewertungen mithilfe von LLM (Large Language Model) und leitet sie per E-Mail an die zuständigen Abteilungen weiter.",
      "zh": "该模板将自动分类客户评价，并通过电子邮件将结果发送到相关部门。"
    },
    "dsl": {
      "components": {
        "Categorize:FourTeamsFold": {
          "obj": {
            "component_name": "Categorize"
          }
        },
        "Categorize:RottenWallsObey": {
          "obj": {
            "component_name": "Categorize"
          }
        },
        "Message:LongSquidsShare": {
          "obj": {
            "component_name": "Message"
          }
        },
        "Message:SevenPlanetsPeel": {
          "obj": {
            "component_name": "Message"
          }
        },
        "VariableAggregator:FlatBerriesRest": {
          "obj": {
            "component_name": "VariableAggregator"
          }
        },
        "begin": {
          "obj": {
            "component_name": "Begin"
          }
        }
      },
      "history": [],
      "globals": {},
      "variables": {},
      "retrieval": []
    },
    "create_date": "",
    "create_time": 0,
    "update_date": "",
    "update_time": 0
  },
  {
    "id": "37",
    "avatar": "",
    "canvas_type": "Marketing",
    "canvas_types": [
      "Marketing"
    ],
    "canvas_category": "agent_canvas",
    "title": {
      "en": "Beginner's data analytics assistant",
      "de": "Datenanalyse-Assistent für Einsteiger",
      "zh": "数据分析入门助手"
    },
    "description": {
      "en": "A beginner-friendly data analysis assistant that guides you through exploring datasets step-by-step, automatically generating code and visualizations while explaining the logic behind each insight. ",
      "de": "Ein anfängerfreundlicher Datenanalyse-Assistent, der Sie Schritt für Schritt durch die Erkundung von Datensätzen führt, automatisch Code und Visualisierungen erstellt und die Logik hinter jedem Einblick erklärt.",
      "zh": "一个面向初学者的数据分析助手，指导您逐步探索数据集，自动生成代码和可视化，同时解释每个洞察背后的逻辑。"
    },
    "dsl": {
      "components": {
        "Agent:SillyStatesRun": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "Message:VastWaspsBrush": {
          "obj": {
            "component_name": "Message"
          }
        },
        "begin": {
          "obj": {
            "component_name": "Begin"
          }
        }
      },
      "history": [],
      "globals": {},
      "variables": {},
      "retrieval": []
    },
    "create_date": "",
    "create_time": 0,
    "update_date": "",
    "update_time": 0
  },
  {
    "id": "1",
    "avatar": "",
    "canvas_type": "Recommended",
    "canvas_types": [
      "Recommended",
      "Agent"
    ],
    "canvas_category": "agent_canvas",
    "title": {
      "en": "Deep research",
      "de": "Tiefgehende Recherche",
      "zh": "Deep research"
    },
    "description": {
      "en": "For professionals in sales, marketing, policy, or consulting, the Multi-Agent Deep research Agentic workflow conducts structured, multi-step investigations across diverse sources and delivers consulting-style reports with clear citations.",
      "de": "Für Fachleute in Vertrieb, Marketing, Politik oder Beratung führt der Multi-Agenten-Tiefenforschungsagent strukturierte, mehrstufige Untersuchungen über verschiedene Quellen durch und liefert Berichte im Beratungsstil mit klaren Quellenangaben.",
      "zh": "专为销售、市场、政策或咨询领域的专业人士设计，多智能体的 Deep research 会结合多源信息进行结构化、多步骤地回答问题，并附带有清晰的引用。"
    },
    "dsl": {
      "components": {
        "Agent:NewPumasLick": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "Message:OrangeYearsShine": {
          "obj": {
            "component_name": "Message"
          }
        },
        "begin": {
          "obj": {
            "component_name": "Begin"
          }
        }
      },
      "history": [],
      "globals": {},
      "variables": {},
      "retrieval": []
    },
    "create_date": "",
    "create_time": 0,
    "update_date": "",
    "update_time": 0
  },
  {
    "id": "12",
    "avatar": "",
    "canvas_type": "Marketing",
    "canvas_types": [
      "Marketing",
      "Recommended"
    ],
    "canvas_category": "agent_canvas",
    "title": {
      "en": "SEO article writer",
      "de": "SEO-Blog-Magnetiseur",
      "zh": "SEO 博客写手"
    },
    "description": {
      "en": "This SEO article writer automatically generates a complete SEO-optimized blog article based on a simple user input. You don't need any writing experience. Just provide a topic or short request — the system will handle the rest.",
      "de": "SEO-Blog-Magnetiseur automatisch einen vollständigen SEO-optimierten Blogartikel basierend auf einer einfachen Benutzereingabe. Sie benötigen keine Schreiberfahrung. Geben Sie einfach ein Thema oder eine kurze Anfrage ein – das System übernimmt den Rest.",
      "zh": "此 SEO 博客写手根据简单的用户输入自动生成完整的SEO博客文章。你无需任何写作经验，只需提供一个主题或简短请求，系统将处理其余部分。"
    },
    "dsl": {
      "components": {
        "Agent:BetterSitesSend": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "Agent:ClearRabbitsScream": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "Agent:EagerNailsRemain": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "Agent:LovelyHeadsOwn": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "Message:LegalBeansBet": {
          "obj": {
            "component_name": "Message"
          }
        },
        "begin": {
          "obj": {
            "component_name": "Begin"
          }
        }
      },
      "history": [],
      "globals": {},
      "variables": {},
      "retrieval": []
    },
    "create_date": "",
    "create_time": 0,
    "update_date": "",
    "update_time": 0
  },
  {
    "id": "13",
    "avatar": "",
    "canvas_type": "Consumer App",
    "canvas_types": [
      "Consumer App"
    ],
    "canvas_category": "agent_canvas",
    "title": {
      "en": "Photo text translator",
      "de": "Bild-Dolmetscher",
      "zh": "图片文字快译"
    },
    "description": {
      "en": "Photo text translator lets you snap any photo containing text—menus, signs, or documents—and instantly recognize and translate it into your language of choice using advanced AI-powered translation technology.",
      "de": "Bild-Dolmetscher ermöglicht es Ihnen, jedes Foto mit Text – Menüs, Schilder oder Dokumente – zu fotografieren und es sofort in Ihre gewünschte Sprache zu erkennen und zu übersetzen, unter Verwendung fortschrittlicher KI-gestützter Übersetzungstechnologie.",
      "zh": "图片文字快译允许您拍摄任何包含文本的照片——菜单、标志或文档——立即识别并转换成您选择的语言。"
    },
    "dsl": {
      "components": {
        "Agent:CoolPandasCrash": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "begin": {
          "obj": {
            "component_name": "Begin"
          }
        },
        "Message:CurlyApplesRelate": {
          "obj": {
            "component_name": "Message"
          }
        }
      },
      "history": [],
      "globals": {},
      "variables": {},
      "retrieval": []
    },
    "create_date": "",
    "create_time": 0,
    "update_date": "",
    "update_time": 0
  },
  {
    "id": "20",
    "avatar": "",
    "canvas_type": "Agent",
    "canvas_types": [
      "Agent",
      "Recommended"
    ],
    "canvas_category": "agent_canvas",
    "title": {
      "en": "Reflective academic paper generator",
      "de": "Schreibhilfe für Reflexionspapiere",
      "zh": "学术论文生成助手"
    },
    "description": {
      "en": "A reflective academic paper generator using local knowledge base, with advanced capabilities in task planning, reasoning, and reflective analysis. Recommended for academic research paper Q&A",
      "de": "Ein Berichtsgenerierungsassistent, der eine lokale Wissensdatenbank nutzt, mit erweiterten Fähigkeiten in Aufgabenplanung, Schlussfolgerung und reflektierender Analyse. Empfohlen für akademische Forschungspapier-Fragen und -Antworten.",
      "zh": "一个使用本地知识库的学术论文生成助手，具备高级能力，包括任务规划、推理和反思性分析。推荐用于学术研究论文问答。"
    },
    "dsl": {
      "components": {
        "Agent:NewPumasLick": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "Message:OrangeYearsShine": {
          "obj": {
            "component_name": "Message"
          }
        },
        "begin": {
          "obj": {
            "component_name": "Begin"
          }
        }
      },
      "history": [],
      "globals": {},
      "variables": {},
      "retrieval": []
    },
    "create_date": "",
    "create_time": 0,
    "update_date": "",
    "update_time": 0
  },
  {
    "id": "8",
    "avatar": "",
    "canvas_type": "Agent",
    "canvas_types": [
      "Agent"
    ],
    "canvas_category": "agent_canvas",
    "title": {
      "en": "SEO article writer",
      "de": "SEO-Blog-Magnetiseur",
      "zh": "SEO 博客写手"
    },
    "description": {
      "en": "This is a multi-agent version of the SEO blog generation workflow. It simulates a small team of AI “writers”, where each agent plays a specialized role — just like a real editorial team.",
      "de": "Dies ist eine Multi-Agenten-Version des Workflows zur Erstellung von SEO-Blogs. Sie simuliert ein kleines Team von KI-„Autoren“, in dem jeder Agent eine spezielle Rolle übernimmt – genau wie in einem echten Redaktionsteam.",
      "zh": "SEO 博客写手可根据简单的用户输入自动生成完整的SEO博客文章。模拟小型“作家”团队，其中每个智能体扮演一个专业角色——就像真正的编辑团队。"
    },
    "dsl": {
      "components": {
        "Agent:LuckyApplesGrab": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "Message:ModernSwansThrow": {
          "obj": {
            "component_name": "Message"
          }
        },
        "begin": {
          "obj": {
            "component_name": "Begin"
          }
        }
      },
      "history": [],
      "globals": {},
      "variables": {},
      "retrieval": []
    },
    "create_date": "",
    "create_time": 0,
    "update_date": "",
    "update_time": 0
  },
  {
    "id": "22",
    "avatar": "",
    "canvas_type": "Customer Support",
    "canvas_types": [
      "Customer Support"
    ],
    "canvas_category": "agent_canvas",
    "title": {
      "en": "Smart customer service specialist",
      "de": "Ecommerce Kundenservice Workflow",
      "zh": "智能客户服务专员"
    },
    "description": {
      "en": "This template helps address complex customer needs, such as comparing product features, providing usage support, and coordinating home installation services.",
      "de": "Diese Vorlage hilft komplexe Kundenbedürfnisse zu erfüllen, wie z.B. den Vergleich von Produktmerkmalen, die Bereitstellung von Nutzungsunterstützung und die Koordination von Hausinstallationsdiensten.",
      "zh": "该模板可帮助解决复杂的客户需求，例如比较产品功能、提供使用支持和协调家庭安装服务。"
    },
    "dsl": {
      "components": {
        "Agent:DeepCoatsDress": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "Agent:PlentyCandiesRefuse": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "Agent:ShinyCooksCall": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "Categorize:NewDonkeysShare": {
          "obj": {
            "component_name": "Categorize"
          }
        },
        "Message:KhakiSymbolsMarry": {
          "obj": {
            "component_name": "Message"
          }
        },
        "Retrieval:EagerTipsFeel": {
          "obj": {
            "component_name": "Retrieval"
          }
        },
        "Retrieval:EightyDaysHappen": {
          "obj": {
            "component_name": "Retrieval"
          }
        },
        "VariableAggregator:GentleLawsSneeze": {
          "obj": {
            "component_name": "VariableAggregator"
          }
        },
        "begin": {
          "obj": {
            "component_name": "Begin"
          }
        }
      },
      "history": [],
      "globals": {},
      "variables": {},
      "retrieval": []
    },
    "create_date": "",
    "create_time": 0,
    "update_date": "",
    "update_time": 0
  },
  {
    "id": "26",
    "avatar": "",
    "canvas_type": "Recommended",
    "canvas_types": [
      "Recommended"
    ],
    "canvas_category": "agent_canvas",
    "title": {
      "en": "Stock market research assistant",
      "de": "Assistent für Börsenforschung",
      "zh": "股市研究助手"
    },
    "description": {
      "en": "This template helps financial analysts quickly organize information — it can automatically retrieve company data, consolidate financial metrics, and integrate research report insights.",
      "de": "Diese Vorlage hilft Finanzanalysten, Informationen schnell zu organisieren – der Agent kann automatisch Unternehmensdaten abrufen, Finanzkennzahlen konsolidieren und Forschungsberichte integrieren.",
      "zh": "这个模板可以帮助金融分析师快速整理信息——它能够自动获取公司数据、整合财务指标，并汇总研报观点。"
    },
    "dsl": {
      "components": {
        "Agent:ManyToesBrush": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "Agent:SadDodosRescue": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "Agent:SharpSlothsSlide": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "CodeExec:LightSheepTrade": {
          "obj": {
            "component_name": "CodeExec"
          }
        },
        "Message:OliveLawsArgue": {
          "obj": {
            "component_name": "Message"
          }
        },
        "Message:TwentyBanksLeave": {
          "obj": {
            "component_name": "Message"
          }
        },
        "Switch:FluffyCoinsSell": {
          "obj": {
            "component_name": "Switch"
          }
        },
        "YahooFinance:QuickAdsDig": {
          "obj": {
            "component_name": "YahooFinance"
          }
        },
        "begin": {
          "obj": {
            "component_name": "Begin"
          }
        }
      },
      "history": [],
      "globals": {},
      "variables": {},
      "retrieval": []
    },
    "create_date": "",
    "create_time": 0,
    "update_date": "",
    "update_time": 0
  },
  {
    "id": "17",
    "avatar": "",
    "canvas_type": "Marketing",
    "canvas_types": [
      "Marketing"
    ],
    "canvas_category": "agent_canvas",
    "title": {
      "en": "Text-to-SQL data expert",
      "de": "Text-to-SQL-Datenexperte",
      "zh": "Text-to-SQL 问数专家"
    },
    "description": {
      "en": "Text-to-SQL data expert lets business users turn plain-English questions into fully formed SQL queries. Simply type your question (e.g., 'Show me last quarter's top 10 products by revenue') and Text-to-SQL data expert generates the exact SQL, runs it against your database, and returns the results in seconds. ",
      "de": "Text-to-SQL-Datenexperte ist ein KI-gestütztes Tool, mit dem Geschäftsanwender einfache englische Fragen in vollständige SQL-Abfragen umwandeln können. Geben Sie einfach Ihre Frage ein (z.B. 'Zeige mir die Top 10 Produkte des letzten Quartals nach Umsatz') und der SQL-Assistent generiert das exakte SQL, führt es gegen Ihre Datenbank aus und liefert die Ergebnisse in Sekunden.",
      "zh": "用户能够将简单文本问题转化为完整的SQL查询并输出结果。只需输入您的问题（例如，展示上个季度前十名按收入排序的产品），SQL助理就会生成精确的SQL语句，对其运行您的数据库，并几秒钟内返回结果。"
    },
    "dsl": {
      "components": {
        "Agent:WickedGoatsDivide": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "ExeSQL:TiredShirtsPull": {
          "obj": {
            "component_name": "ExeSQL"
          }
        },
        "Message:ShaggyMasksAttend": {
          "obj": {
            "component_name": "Message"
          }
        },
        "Retrieval:HappyTiesFilm": {
          "obj": {
            "component_name": "Retrieval"
          }
        },
        "Retrieval:SmartNewsHammer": {
          "obj": {
            "component_name": "Retrieval"
          }
        },
        "Retrieval:SweetDancersAppear": {
          "obj": {
            "component_name": "Retrieval"
          }
        },
        "begin": {
          "obj": {
            "component_name": "Begin"
          }
        }
      },
      "history": [],
      "globals": {},
      "variables": {},
      "retrieval": []
    },
    "create_date": "",
    "create_time": 0,
    "update_date": "",
    "update_time": 0
  },
  {
    "id": "25",
    "avatar": "",
    "canvas_type": "Ingestion Pipeline",
    "canvas_types": [
      "Ingestion Pipeline"
    ],
    "canvas_category": "dataflow_canvas",
    "title": {
      "en": "Title Chunker",
      "de": "Titel basierte Segmentierung",
      "zh": "标题切片"
    },
    "description": {
      "en": "This template slices the parsed file based on its title structure. It is ideal for documents with well-defined headings, such as product manuals, legal contracts, research reports, and academic papers.",
      "de": "Diese Vorlage segmentiert die geparste Datei basierend auf ihrer Titelstruktur. Sie eignet sich ideal für Dokumente mit klar definierten Überschriften, wie Produkthandbücher, Verträge, Forschungsberichte und wissenschaftliche Arbeiten.",
      "zh": "此模板将解析后的文件按标题结构进行切片，适用于具有清晰标题层级的文档类型，如产品手册、合同法规、研究报告和学术论文等。"
    },
    "dsl": {
      "components": {
        "Extractor:DryRatsGive": {
          "obj": {
            "component_name": "Extractor"
          }
        },
        "File": {
          "obj": {
            "component_name": "File"
          }
        },
        "Parser:HipSignsRhyme": {
          "obj": {
            "component_name": "Parser"
          }
        },
        "TitleChunker:WideResultsTeach": {
          "obj": {
            "component_name": "TitleChunker"
          }
        },
        "Tokenizer:WackyOnionsFly": {
          "obj": {
            "component_name": "Tokenizer"
          }
        }
      },
      "history": [],
      "globals": {},
      "variables": {},
      "retrieval": []
    },
    "create_date": "",
    "create_time": 0,
    "update_date": "",
    "update_time": 0
  },
  {
    "id": "14",
    "avatar": "",
    "canvas_type": "Consumer App",
    "canvas_types": [
      "Consumer App"
    ],
    "canvas_category": "agent_canvas",
    "title": {
      "en": "Trip planner",
      "de": "Reiseplaner",
      "zh": "旅行规划师"
    },
    "description": {
      "en": "This smart trip planner utilizes LLM technology to automatically generate customized travel itineraries, with optional tool integration for enhanced reliability.",
      "de": "Dieser intelligente Reiseplaner nutzt LLM-Technologie zur automatischen Generierung maßgeschneiderter Reiserouten mit optionaler Tool-Integration für erhöhte Zuverlässigkeit.",
      "zh": "智能旅行规划师将利用大模型自动生成定制化的旅行行程，附带可选工具集成，以增强可靠性。"
    },
    "dsl": {
      "components": {
        "Agent:OddGuestsPump": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "Agent:RichTermsCamp": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "Agent:WeakCarrotsTan": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "Message:ThickEyesUnite": {
          "obj": {
            "component_name": "Message"
          }
        },
        "begin": {
          "obj": {
            "component_name": "Begin"
          }
        }
      },
      "history": [],
      "globals": {},
      "variables": {},
      "retrieval": []
    },
    "create_date": "",
    "create_time": 0,
    "update_date": "",
    "update_time": 0
  },
  {
    "id": "27",
    "avatar": "",
    "canvas_type": "Agent",
    "canvas_types": [
      "Agent"
    ],
    "canvas_category": "agent_canvas",
    "title": {
      "en": "Interactive Agent",
      "de": "Interaktiver Agent",
      "zh": "可交互的 Agent"
    },
    "description": {
      "en": "During the Agent’s execution, users can actively intervene and interact with the Agent to adjust or guide its output, ensuring the final result aligns with their intentions.",
      "de": "Wahrend der Ausführung des Agenten können Benutzer aktiv eingreifen und mit dem Agenten interagieren, um dessen Ausgabe zu steuern, sodass das Endergebnis ihren Vorstellungen entspricht.",
      "zh": "在 Agent 的运行过程中，用户可以随时介入，与 Agent 进行交互，以调整或引导生成结果，使最终输出更符合预期。"
    },
    "dsl": {
      "components": {
        "Agent:LargeFliesMelt": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "Agent:TangyWordsType": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "Message:FreshWallsStudy": {
          "obj": {
            "component_name": "Message"
          }
        },
        "UserFillUp:GoldBroomsRelate": {
          "obj": {
            "component_name": "UserFillUp"
          }
        },
        "begin": {
          "obj": {
            "component_name": "Begin"
          }
        }
      },
      "history": [],
      "globals": {},
      "variables": {},
      "retrieval": []
    },
    "create_date": "",
    "create_time": 0,
    "update_date": "",
    "update_time": 0
  },
  {
    "id": "16",
    "avatar": "",
    "canvas_type": "Other",
    "canvas_types": [
      "Other"
    ],
    "canvas_category": "agent_canvas",
    "title": {
      "en": "WebSearch Assistant",
      "de": "Websuche Assistent",
      "zh": "网页搜索助手"
    },
    "description": {
      "en": "A chat assistant template that integrates information extracted from a knowledge base and web searches to respond to queries. Let's start by setting up your knowledge base in 'Retrieval'!",
      "de": "Eine Chat-Assistenten-Vorlage, die Informationen aus einer Wissensdatenbank und Websuchen integriert, um auf Anfragen zu antworten. Beginnen wir mit der Einrichtung Ihrer Wissensdatenbank unter 'Retrieval'!",
      "zh": "集成了从知识库和网络搜索中提取的信息回答用户问题。让我们从设置您的知识库开始检索！"
    },
    "dsl": {
      "components": {
        "Agent:SmartSchoolsCross": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "Agent:ThreePathsDecide": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "Agent:WildGoatsRule": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "Message:ShaggyRingsCrash": {
          "obj": {
            "component_name": "Message"
          }
        },
        "Retrieval:WarmTimesRun": {
          "obj": {
            "component_name": "Retrieval"
          }
        },
        "begin": {
          "obj": {
            "component_name": "Begin"
          }
        }
      },
      "history": [],
      "globals": {},
      "variables": {},
      "retrieval": []
    },
    "create_date": "",
    "create_time": 0,
    "update_date": "",
    "update_time": 0
  },
  {
    "id": "9",
    "avatar": "",
    "canvas_type": "Recommended",
    "canvas_types": [
      "Recommended"
    ],
    "canvas_category": "agent_canvas",
    "title": {
      "en": "Your starter dataset chatbot",
      "de": "Dein Starter-Datensatz-Chatbot",
      "zh": "入门级知识库聊天助手"
    },
    "description": {
      "en": "This is a document question-and-answer system based on a knowledge base. When a user asks a question, it retrieves relevant document content to provide accurate answers.",
      "de": "Dies ist ein dokumentenbasiertes Frage-und-Antwort-System auf Basis einer Wissensdatenbank. Wenn ein Benutzer eine Frage stellt, werden relevante Dokumenteninhalte abgerufen, um genaue Antworten zu liefern.",
      "zh": "基于知识库的入门级知识库聊天助手，当用户提出问题时，会检索相关本地文档并提供准确回答。"
    },
    "dsl": {
      "components": {
        "Agent:StalePandasDream": {
          "obj": {
            "component_name": "Agent"
          }
        },
        "Message:BrownPugsStick": {
          "obj": {
            "component_name": "Message"
          }
        },
        "begin": {
          "obj": {
            "component_name": "Begin"
          }
        }
      },
      "history": [],
      "globals": {},
      "variables": {},
      "retrieval": []
    },
    "create_date": "",
    "create_time": 0,
    "update_date": "",
    "update_time": 0
  }
] as const;
